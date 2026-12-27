import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TIMEFRAMES, BAR_MS, type Candle } from "../model/venue.js";
import { VenueError, type Venue, type VenueFetch } from "./garuda.js";
import { newPhoenix, OWN_ACCOUNT, PHOENIX_MAX_BARS, phoenixFirst, withPhoenix } from "./phoenix.js";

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
});

describe("Garuda with Phoenix beside it", () => {
  const candle = (close: bigint): Candle => ({ time: H, open: close, high: close, low: close, close });
  const no = (why: string) => () => Promise.reject(new VenueError(503, why));
  const garuda = (candles: Venue["candles"]): Venue => ({ rules: () => Promise.resolve([{ ...OWN_ACCOUNT, id: "squire", name: "Squire" }]), markets: () => Promise.resolve([]), candles, key: no("key"), account: no("account"), order: () => Promise.resolve({ kind: "unknown", reason: "garuda" }) });
  const phoenix = (candles: Venue["candles"]) => ({ assets: () => Promise.resolve([]), candles });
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
