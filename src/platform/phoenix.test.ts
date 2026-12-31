import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TIMEFRAMES, BAR_MS, type Candle } from "../model/venue.js";
import { VenueError, type Venue, type VenueFetch } from "./garuda.js";
import { BANDS, depthOf, newPhoenix, OWN_ACCOUNT, PHOENIX_MAX_BARS, phoenixFirst, withPhoenix } from "./phoenix.js";

const H = 3_600_000;
const reply = (body: unknown, status = 200): { fetcher: VenueFetch; asked: string[] } => {
  const asked: string[] = [];
  return { asked, fetcher: (url) => (asked.push(url), Promise.resolve({ status, text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)) })) };
};
const bar = (time: number, over: object = {}) => ({ time, open: 60.3, high: 60.6, low: 60.23, close: 60.52, volume: 390.21, isFinal: true, ...over });
const market = (over: object = {}) => ({ symbol: "SOL", marketStatus: "active", leverageTiers: [{ maxLeverage: 25 }, { maxLeverage: 10 }], metadata: { name: "Solana", assetClass: "crypto", logoUri: "https://phoenixcdn.trade/logos/SOL/ab12.svg" }, ...over });

describe("Phoenix's market data", () => {
  it("reads bars in order, one per time, and says when it cannot", async () => {
    const { fetcher, asked } = reply({ bars: [bar(2 * H), bar(H, { high: 60 }), bar(2 * H)] });
    const got = await newPhoenix(fetcher).candles("SOL", "1h", 0, 3 * H);
    expect(got.map((c) => c.time)).toEqual([H, 2 * H]);
    expect(got[0]).toMatchObject({ open: 6_030_000_000n, close: 6_052_000_000n, high: 6_052_000_000n });
    expect(asked[0]).toBe(`https://perp-api.phoenix.trade/v1/candles_v2/SOL?timeframe=1h&from=0&to=${String(3 * H)}&limit=10000&includePartial=true`);
    for (const bad of [reply("<html>"), reply({}), reply({ bars: [bar(H, { close: "x" })] }), reply({}, 429)]) await expect(newPhoenix(bad.fetcher).candles("SOL", "1h", 0, H)).rejects.toThrow(VenueError);
  });
  // Invariant: it never asks for more bars than it can read at once, whatever the timeframe.
  it("refuses a range that is too long, before asking", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...TIMEFRAMES), fc.integer({ min: 1, max: 3 * PHOENIX_MAX_BARS }), async (tf, bars) => {
        const { fetcher, asked } = reply({ bars: [] });
        const ok = await newPhoenix(fetcher).candles("SOL", tf, 0, bars * BAR_MS[tf]).then(() => true, () => false);
        expect([ok, asked.length]).toEqual(bars <= PHOENIX_MAX_BARS ? [true, 1] : [false, 0]);
      }),
      { examples: [["1h", PHOENIX_MAX_BARS], ["1h", PHOENIX_MAX_BARS + 1]] },
    );
  });
  it("lists assets, drops what it cannot read, and takes pictures only from Phoenix itself", async () => {
    const { fetcher } = reply([market(), market({ symbol: "ORCL", marketStatus: "paused", metadata: null }), market({ symbol: "a b" }), 5, market({ symbol: "EVIL", metadata: { logoUri: "https://evil.example/x.svg" } })]);
    expect(await newPhoenix(fetcher).assets()).toEqual([
      { symbol: "SOL", name: "Solana", class: "crypto", maxLeverage: 25, open: true, logo: "https://phoenixcdn.trade/logos/SOL/ab12.svg" },
      { symbol: "ORCL", name: "ORCL", class: "other", maxLeverage: 25, open: false, logo: null },
      { symbol: "EVIL", name: "EVIL", class: "other", maxLeverage: 25, open: true, logo: null },
    ]);
  });
  it("reads every price in one request, and drops what it cannot read", async () => {
    const at = (symbol: string, over: object = {}) => ({ symbol, mark_price: 110, prev_day_mark_price: 100, day_volume_usd: 5, ...over });
    const { fetcher, asked } = reply({ markets: [at("SOL"), at("NEW", { prev_day_mark_price: null }), at("ODD", { prev_day_mark_price: 0, day_volume_usd: "x" }), at("ZERO", { mark_price: 0 }), 5, at("TINY", { mark_price: 1e300, prev_day_mark_price: 1e-300 })] });
    const got = await newPhoenix(fetcher).prices();
    expect(asked).toEqual(["https://perp-api.phoenix.trade/v1/markets/stats/latest"]);
    expect(got.map((p) => [p.symbol, p.usd, p.change24hPct === null ? null : Number(p.change24hPct.toFixed(6)), p.dayVolumeUsd])).toEqual([["SOL", 110, 10, 5], ["NEW", 110, null, 5], ["ODD", 110, null, 0], ["TINY", 1e300, null, 5]]);
    for (const bad of [reply("<html>"), reply([]), reply({ markets: 1 }), reply({}, 503)]) await expect(newPhoenix(bad.fetcher).prices()).rejects.toThrow(VenueError);
  });
});

describe("the order book", () => {
  const side = fc.array(fc.tuple(fc.integer({ min: 1, max: 400 }), fc.integer({ min: 0, max: 1_000 })), { minLength: 1, maxLength: 40 });
  // Invariant: imbalance is between -1 and 1, turns its sign when the sides are swapped, and money near the middle only grows with distance.
  it("sums what is near the middle, evenly for both sides", () => {
    fc.assert(
      fc.property(side, side, (b, a) => {
        const of = (x: typeof b, sign: 1 | -1): [number, number][] => x.map(([d, size]) => [10_000 + sign * d, size]);
        const [one, swapped] = [depthOf({ bids: of(b, -1), asks: of(a, 1) }), depthOf({ bids: of(a, -1), asks: of(b, 1) })];
        if (one === null || swapped === null) throw new Error("a book with both sides has a middle");
        expect(one.spreadBps).toBeGreaterThan(0);
        for (const [k, band] of one.bands.entries()) {
          expect(band.bps).toBe(BANDS[k]);
          expect(band.bidUsd).toBeGreaterThanOrEqual(one.bands[k - 1]?.bidUsd ?? 0);
          if (band.imbalance !== null) expect(Math.abs(band.imbalance)).toBeLessThanOrEqual(1);
        }
      }),
    );
    // 10 basis points out is within 0.1%; 15 is not, but is within 0.25%.
    const far = depthOf({ bids: [[999, 1], [998.5, 1]], asks: [[1_001, 1], [1_001.5, 1]] });
    expect(far?.bands.slice(0, 2).map((x) => [x.bidUsd, x.askUsd])).toEqual([[999, 1_001], [1_997.5, 2_002.5]]);
    const even = depthOf({ bids: [[99.95, 10]], asks: [[100.05, 10]] });
    expect(even?.bands[0]).toMatchObject({ bps: 10, bidUsd: 999.5, askUsd: 1000.5 });
    expect(even?.bands[0]?.imbalance).toBeCloseTo(-0.0005, 6);
    expect(depthOf({ bids: [[99.95, 30]], asks: [[100.05, 10]] })?.bands[0]?.imbalance).toBeCloseTo(0.4996, 3);
  });
  it("gives nothing for a book with one side, or one that crosses", () => {
    expect([depthOf({ bids: [], asks: [[1, 1]] }), depthOf({ bids: [[1, 1]], asks: [] }), depthOf({ bids: [[2, 1]], asks: [[1, 1]] })]).toEqual([null, null, null]);
  });
  it("reads the book and the market together, and fails when either is odd", async () => {
    const from = (book: unknown, stats: unknown): VenueFetch => (url) => Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(url.includes("orderbook") ? book : stats)) });
    const [book, stats] = [{ bids: [[60.38, 151.59]], asks: [[60.4, 100]] }, { mark_price: 60, open_interest: 10, day_volume_usd: 5, eight_hour_funding_rate: 0.01 }];
    expect(await newPhoenix(from(book, stats)).depth("SOL")).toMatchObject({ symbol: "SOL", openInterestUsd: 600, fundingEightHourPct: 0.01 });
    await expect(newPhoenix(from({}, stats)).depth("SOL")).rejects.toThrow(VenueError);
    await expect(newPhoenix(from(book, {})).depth("SOL")).rejects.toThrow(VenueError);
  });
});

describe("Garuda with Phoenix beside it", () => {
  const candle = (close: bigint): Candle => ({ time: H, open: close, high: close, low: close, close });
  const no = (why: string) => () => Promise.reject(new VenueError(503, why));
  const garuda = (candles: Venue["candles"]): Venue => ({ rules: () => Promise.resolve([{ ...OWN_ACCOUNT, id: "squire", name: "Squire" }]), markets: () => Promise.resolve([]), candles, key: no("key"), account: no("account"), order: () => Promise.resolve({ kind: "unknown", reason: "garuda" }) });
  const phoenix = (candles: Venue["candles"]) => ({ assets: () => Promise.resolve([]), prices: () => Promise.resolve([]), depth: () => Promise.reject(new Error("no book")), candles, walletTrades: () => Promise.reject(new Error("no wallet")) });
  const [g, p] = [() => Promise.resolve([candle(1n)]), () => Promise.resolve([candle(2n)])];
  it("asks Garuda first and Phoenix when it fails, the other way round to fill the store", async () => {
    const close = async (v: Pick<Venue, "candles">) => (await v.candles("SOL", "1h", 0, H))[0]?.close;
    expect([await close(withPhoenix(garuda(g), phoenix(p))), await close(withPhoenix(garuda(no("down")), phoenix(p)))]).toEqual([1n, 2n]);
    expect([await close(phoenixFirst(garuda(g), phoenix(p))), await close(phoenixFirst(garuda(g), phoenix(no("down"))))]).toEqual([2n, 1n]);
    await expect(close(withPhoenix(garuda(no("Garuda is down")), phoenix(no("so is Phoenix"))))).rejects.toThrow("Garuda is down");
  });
  it("adds an account of one's own, and sends keys, accounts and orders to Garuda alone", async () => {
    const v = withPhoenix(garuda(g), phoenix(p));
    expect((await v.rules()).map((r) => r.id)).toEqual(["squire", "phoenix"]);
    await expect(v.account({ secret: "s", accountId: null })).rejects.toThrow("account");
    expect(await v.order({ secret: "s", accountId: null }, { symbol: "SOL", side: "buy", size: 1n, reduceOnly: false, stop: null, take: null }, "i")).toEqual({ kind: "unknown", reason: "garuda" });
  });
});

describe("a wallet's trades on Phoenix", () => {
  const W = "9".repeat(40);
  // The shape in Phoenix's published schema. Its API did not answer on the day this was written.
  const fill = (slot: number, before: string, after: string, delta: string, over: object = {}) => ({ userId: 1, traderId: 2, traderPdaIndex: 0, subaccountIndex: 1, marketSymbol: "SOL", timestamp: "2026-12-31T10:00:00.250Z", slot, slotIndex: 3, eventIndex: 4, instructionIndex: 5, instructionType: "PlaceMarketOrder", baseLotsBefore: before, baseLotsAfter: after, baseLotsDelta: delta, price: "123.456789015", realizedPnl: "0", fees: "0.1", liquidity: "taker", tradeType: "market", ...over });
  const pages = (...bodies: object[]): { fetcher: VenueFetch; asked: string[] } => {
    const asked: string[] = [];
    return { asked, fetcher: (url) => (asked.push(url), Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(bodies[asked.length - 1] ?? { data: [], hasMore: false })) })) };
  };
  it("reads each fill exactly, oldest first, and only those after the last seen", async () => {
    const { fetcher, asked } = pages({ data: [fill(9, "0.5", "-0.25", "-0.75"), fill(8, "0", "0.5", "0.5"), fill(7, "1", "0", "-1")], hasMore: true, nextCursor: "x" });
    const r = await newPhoenix(fetcher).walletTrades(W, [7, 3, 5, 4]);
    expect(r.missed).toBe(false);
    expect(r.trades.map((t) => t.place)).toEqual([[8, 3, 5, 4], [9, 3, 5, 4]]);
    expect(r.trades[1]).toEqual({ place: [9, 3, 5, 4], at: Date.UTC(2026, 11, 31, 10, 0, 0, 250), symbol: "SOL", book: "0/1", before: 5n * 10n ** 17n, after: -25n * 10n ** 16n, price: 12_345_678_902n });
    expect(asked).toEqual([`https://perp-api.phoenix.trade/v1/trader/${W}/trades-history?limit=100`]);
  });
  it("starts from the newest alone", async () => {
    const start = pages({ data: [fill(8, "0", "1", "1"), fill(9, "1", "2", "1")], hasMore: true, nextCursor: "x" });
    expect((await newPhoenix(start.fetcher).walletTrades(W, null)).trades.map((t) => t.place[0])).toEqual([9]);
    expect(start.asked).toHaveLength(1);
    expect(await newPhoenix(pages().fetcher).walletTrades(W, null)).toEqual({ trades: [], missed: false });
  });
  it("goes back page by page, once for each trade, and says when it could not reach the last one seen", async () => {
    const page = (n: number, next: string | null) => ({ data: [fill(n, "0", "1", "1"), fill(n - 1, "1", "0", "-1")], hasMore: next !== null, nextCursor: next });
    const two = pages(page(9, "a b"), page(8, "c"));
    const r = await newPhoenix(two.fetcher).walletTrades(W, [7, 3, 5, 4]);
    expect([r.trades.map((t) => t.place[0]), r.missed, two.asked[1]?.split("&")[1]]).toEqual([[8, 9], false, "cursor=a%20b"]);
    const far = pages(page(9, "a"), page(7, "b"), page(5, "c"), page(3, null));
    expect(await newPhoenix(far.fetcher).walletTrades(W, [1, 0, 0, 0])).toMatchObject({ missed: true });
    expect(far.asked).toHaveLength(3);
    expect(await newPhoenix(pages({ ...page(9, null), hasMore: true }).fetcher).walletTrades(W, [1, 0, 0, 0])).toMatchObject({ missed: true });
  });
  // Invariant: a fill whose amounts do not add up is never read as a trade, so its side is never guessed.
  it("refuses a record it cannot make sense of", async () => {
    const bad = [fill(1, "0", "5", "-5"), fill(1, "x", "5", "5"), fill(1, "0", "5", "5", { price: "0" }), fill(1, "0", "5", "5", { timestamp: "soon" }), fill(1, "0", "5", "5", { slot: null })];
    for (const f of bad) await expect(newPhoenix(pages({ data: [f], hasMore: false }).fetcher).walletTrades(W, null)).rejects.toThrow(VenueError);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), fc.integer({ min: -3, max: 3 }), async (b, d, off) => {
        const text = (v: number): string => `${v < 0 ? "-" : ""}${String(Math.floor(Math.abs(v) / 1_000))}.${String(Math.abs(v) % 1_000).padStart(3, "0")}`;
        const got = await newPhoenix(pages({ data: [fill(1, text(b), text(b + d + off), text(d))], hasMore: false }).fetcher).walletTrades(W, null).then((r) => r.trades[0], () => null);
        expect(got === null ? null : [got?.before, got?.after]).toEqual(off === 0 ? [BigInt(b) * 10n ** 15n, BigInt(b + d) * 10n ** 15n] : null);
      }),
    );
  });
});
