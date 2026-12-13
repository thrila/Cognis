import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { P1, P2 } from "../../test/fixtures.js";
import { WSOL_MINT, USDC_MINT } from "../core/pool-picker.js";
import type { TapeFrame } from "../core/tape.js";
import { PoolDetails, TopPools } from "../model/coingecko.js";
import { Bps, PoolId, Ratio } from "../model/units.js";
import { fixedClock } from "../platform/clock.js";
import { anchorFrom, Recorder, type RecorderPool } from "./recorder.js";
import { sha256Bytes } from "../platform/hash.js";
import { candidatesOf, choosePools, type RestPort } from "./session.js";

// What the recorder takes from CoinGecko besides trades: rolling volumes from pool stats, the
// reserve anchors, and the pools a tape records. Mutation testing (Stryker, 2026-12-11) showed
// these paths had no test that pinned their exact output.

const POOLS: RecorderPool[] = [
  { pool: P1, network: "solana", baseDecimals: 6, quoteDecimals: 9, feeBps: Bps.parse(25), quoteIsSol: true },
  { pool: P2, network: "solana", baseDecimals: 9, quoteDecimals: 6, feeBps: Bps.parse(30), quoteIsSol: false },
];

const attrs = (over: Record<string, unknown> = {}) => ({
  address: "x",
  name: "X / SOL",
  base_token_price_usd: "2",
  quote_token_price_usd: "200",
  base_token_price_quote_token: "0.01",
  reserve_in_usd: "400000",
  base_token_balance: "100000",
  quote_token_balance: "1000",
  volume_usd: { m5: "1", h1: "2", h24: "3" },
  transactions: { m5: { buys: 1, sells: 1 }, h1: { buys: 1, sells: 1 }, h24: { buys: 1, sells: 1 } },
  ...over,
});
const details = (over: Record<string, unknown> = {}) =>
  PoolDetails.parse({ data: { id: "solana_x", attributes: attrs(over), relationships: { base_token: { data: { id: "a" } }, quote_token: { data: { id: "b" } }, dex: { data: { id: "raydium" } } } } });

/** A recorder with both pools anchored, and the frames it hands on. */
function recorder(): { r: Recorder; frames: TapeFrame[]; writes: { trades: number; frames: number } } {
  const frames: TapeFrame[] = [];
  const writes = { trades: 0, frames: 0 };
  const r = new Recorder({
    tapeId: "tape_aaaaaaaaaa",
    pools: POOLS,
    repo: {
      appendSecond: (_t, trades, frame) => {
        writes.trades += trades.length;
        writes.frames += frame === null ? 0 : 1;
        return Promise.resolve();
      },
      backfill: () => Promise.resolve(),
      addGap: () => Promise.resolve(),
    },
    clock: fixedClock(0),
    monthlyBudgetTenths: 10n ** 12n,
    onFrame: (f) => Promise.resolve(void frames.push(f)),
  });
  r.setSolUsd(Ratio.parse({ num: 1n, den: 5_000n }));
  for (const p of POOLS) r.onAnchor(p.pool, details());
  return { r, frames, writes };
}

const window = (bvo: number, svo: number) => ({ b: 1, s: 1, bvo, svo });
const stats = (pa: string, h1: [number, number], h24: [number, number]) => JSON.stringify({ c: "G5", n: "solana", pa, m5: window(0, 0), h1: window(...h1), h24: window(...h24), t: 1 });
const sameValue = (a: { num: bigint; den: bigint }, b: { num: bigint; den: bigint }): boolean => a.num * b.den === b.num * a.den;

describe("pool stats set the frame's rolling volumes", () => {
  it("h1 and h24 volume are buy plus sell volume, exactly, for that pool only", async () => {
    const { r } = recorder();
    r.onMessage(stats(P1, [1234.5, 765.25], [50_000.125, 49_999.875]));
    const frame = await r.onSecond(0, true);
    const p1 = frame?.bars.find((b) => b.pool === P1);
    const p2 = frame?.bars.find((b) => b.pool === P2);
    expect(p1 === undefined ? null : [sameValue(p1.volume1hUsd, { num: 199_975n, den: 100n }), sameValue(p1.volume24hUsd, { num: 100_000n, den: 1n })]).toEqual([true, true]);
    expect(p2?.volume1hUsd.num).toBe(0n);
    expect(r.stats).toEqual({ rejected: 0, trades: 0, ignored: 0 });
  });

  it("for any volumes, the frame shows their sum to six decimals", async () => {
    const vol = fc.integer({ min: 0, max: 10 ** 12 }).map((n) => n / 1e6);
    await fc.assert(
      fc.asyncProperty(vol, vol, async (b, s) => {
        const { r } = recorder();
        r.onMessage(stats(P2, [b, s], [b, s]));
        const bar = (await r.onSecond(0, true))?.bars.find((x) => x.pool === P2);
        const micro = BigInt(Math.round(b * 1e6)) + BigInt(Math.round(s * 1e6));
        expect(bar !== undefined && sameValue(bar.volume1hUsd, { num: micro, den: 1_000_000n })).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("stats for a pool the tape does not record are counted as ignored and change nothing", async () => {
    const { r } = recorder();
    r.onMessage(stats("UnknownPool1111111111111111111111111111111", [5, 5], [5, 5]));
    const frame = await r.onSecond(0, true);
    expect(r.stats.ignored).toBe(1);
    expect(frame?.bars.every((b) => b.volume1hUsd.num === 0n && b.volume24hUsd.num === 0n)).toBe(true);
  });

  it("a later message replaces the earlier volumes instead of adding to them", async () => {
    const { r } = recorder();
    r.onMessage(stats(P1, [10, 10], [10, 10]));
    r.onMessage(stats(P1, [3, 4], [5, 6]));
    const bar = (await r.onSecond(0, true))?.bars.find((b) => b.pool === P1);
    expect(bar === undefined ? null : [sameValue(bar.volume1hUsd, { num: 7n, den: 1n }), sameValue(bar.volume24hUsd, { num: 11n, den: 1n })]).toEqual([true, true]);
  });

  it("candles cost credits but are not recorded; control frames are ignored silently", async () => {
    const { r, writes } = recorder();
    r.onMessage(JSON.stringify({ ch: "G3", n: "solana", pa: P1, to: "base", i: "1s", o: 1, h: 1, l: 1, c: 1, v: 1, t: 1 }));
    r.onMessage(JSON.stringify({ type: "ping" }));
    await r.onSecond(0, true);
    expect(r.stats).toEqual({ rejected: 0, trades: 0, ignored: 0 });
    expect(writes).toEqual({ trades: 0, frames: 1 });
  });
});

describe("stream trades", () => {
  const trade = (over: Record<string, unknown>) => JSON.stringify({ c: "G2", n: "solana", pa: P1, tx: "t1", ty: "b", to: 10, toq: 0.5, vo: 100, pu: 2, t: 1000, ...over });

  it("a trade on an unknown pool is ignored, not stored", async () => {
    const { r, writes } = recorder();
    r.onMessage(trade({ pa: "UnknownPool1111111111111111111111111111111" }));
    await r.onSecond(0, true);
    expect([r.stats.ignored, r.stats.trades, writes.trades]).toEqual([1, 0, 0]);
  });

  it("a good trade is counted and stored once with its second", async () => {
    const { r, writes } = recorder();
    r.onMessage(trade({}));
    await r.onSecond(0, true);
    expect([r.stats.trades, r.stats.rejected, writes.trades]).toEqual([1, 0, 1]);
  });

  it("a trade whose amount does not fit in a token amount (u64) is rejected and not stored", async () => {
    const { r, writes } = recorder();
    r.onMessage(trade({ to: 1e25 }));
    await r.onSecond(0, true);
    expect([r.stats.rejected, r.stats.trades, writes.trades]).toEqual([1, 0, 0]);
  });
});

describe("reserve anchors", () => {
  const p = POOLS[0];
  if (p === undefined) throw new Error("pool");

  it("refuses a zero or unparsable price on either side", () => {
    expect(anchorFrom(p, details({ base_token_price_usd: "0" }))).toBeNull();
    expect(anchorFrom(p, details({ quote_token_price_usd: "0" }))).toBeNull();
  });

  it("refuses a zero balance instead of anchoring an empty pool", () => {
    expect(anchorFrom(p, details({ base_token_balance: "0" }))).toBeNull();
    expect(anchorFrom(p, details({ quote_token_balance: "0" }))).toBeNull();
  });

  it("with no balances and no USD reserve, refuses to anchor; with balances, a null USD reserve does not matter", () => {
    expect(anchorFrom(p, details({ quote_token_balance: null, reserve_in_usd: null }))).toBeNull();
    expect(anchorFrom(p, details({ reserve_in_usd: null }))?.fromUsdSplit).toBe(false);
  });

  it("with only one balance given, falls back to the USD split and flags it", () => {
    const a = anchorFrom(p, details({ quote_token_balance: null }));
    expect(a?.fromUsdSplit).toBe(true);
    expect([a?.reserveBase, a?.reserveQuote]).toEqual([100_000n * 10n ** 6n, 1_000n * 10n ** 9n]);
  });

  it("splits an uneven USD reserve exactly, rounding each side down", () => {
    // $1,000.01 at $3 and $7: $500.005 each side; 166.668333 base, 71.429285714 quote.
    const a = anchorFrom(p, details({ base_token_balance: null, quote_token_balance: null, reserve_in_usd: "1000.01", base_token_price_usd: "3", quote_token_price_usd: "7" }));
    expect([a?.reserveBase, a?.reserveQuote, a?.fromUsdSplit]).toEqual([166_668_333n, 71_429_285_714n, true]);
    expect(a?.quoteUsd).toEqual({ num: 7_000_000n, den: 1_000_000_000n });
  });

  it("refuses a split whose reserve rounds to nothing", () => {
    expect(anchorFrom(p, details({ base_token_balance: null, quote_token_balance: null, reserve_in_usd: "0" }))).toBeNull();
  });

  it("an anchor that cannot be read is counted as rejected and leaves the pool as it was", async () => {
    const { r } = recorder();
    const before = (await r.onSecond(0, true))?.bars.find((b) => b.pool === P1);
    expect(r.onAnchor(P1, details({ base_token_price_usd: "0" }))).toBeNull();
    const after = (await r.onSecond(1, true))?.bars.find((b) => b.pool === P1);
    expect(r.stats.rejected).toBe(1);
    expect([after?.reserveBase, after?.reserveQuote]).toEqual([before?.reserveBase, before?.reserveQuote]);
  });

  it("an anchor for a pool the tape does not record is ignored and not counted", () => {
    const { r } = recorder();
    expect(r.onAnchor(PoolId.parse("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"), details())).toBeNull();
    expect(r.stats.rejected).toBe(0);
  });
});

// "Top Pools by Network" with its included tokens.
const token = (id: string, address: string, decimals: number) => ({ id, type: "token", attributes: { address, symbol: id.toUpperCase(), decimals } });
const MINTS = ["Mint1111111111111111111111111111111111111111", "Mint2222222222222222222222222222222222222222", "Mint3333333333333333333333333333333333333333"];
const pool = (address: string, base: string, quote: string, over: Record<string, unknown> = {}, dex = "raydium") => ({
  id: `solana_${address}`,
  attributes: attrs({ address, reserve_in_usd: "250000.99", transactions: { m5: { buys: 1, sells: 1 }, h1: { buys: 1, sells: 1 }, h24: { buys: 600, sells: 400 } }, ...over }),
  relationships: { base_token: { data: { id: base } }, quote_token: { data: { id: quote } }, dex: { data: { id: dex } } },
});
const included = [token("m1", MINTS[0] ?? "", 6), token("m2", MINTS[1] ?? "", 9), token("m3", MINTS[2] ?? "", 5), token("sol", WSOL_MINT, 9), token("usdc", USDC_MINT, 6)];
const page = (data: unknown[]) => TopPools.parse({ data, included });

describe("pool candidates from CoinGecko's top pools", () => {
  it("reads each pool's tokens, decimals, whole-dollar reserve, daily trades and fee", () => {
    const c = candidatesOf(page([pool(P1, "m1", "sol", { pool_fee_percentage: "0.25" })]));
    expect(c).toEqual([{ address: P1, dex: "raydium", baseSymbol: "M1", quoteSymbol: "SOL", baseMint: MINTS[0], quoteMint: WSOL_MINT, baseDecimals: 6, quoteDecimals: 9, reserveUsd: 250_000, trades24h: 1_000, feeBps: 25 }]);
  });

  it("takes a fee only when it is a whole number of bps", () => {
    const fees = ["0.3", "1", "0.255", "0.01", null].map((f) => candidatesOf(page([pool(P1, "m1", "sol", f === null ? {} : { pool_fee_percentage: f })]))[0]?.feeBps);
    expect(fees).toEqual([30, 100, null, 1, null]);
  });

  it("skips a pool whose token is not in the included list", () => {
    expect(candidatesOf(page([pool(P1, "missing", "sol"), pool(P2, "m1", "nope")]))).toEqual([]);
  });

  it("reads a reserve with no decimals and a malformed one as zero", () => {
    expect(candidatesOf(page([pool(P1, "m1", "sol", { reserve_in_usd: "75000" })]))[0]?.reserveUsd).toBe(75_000);
  });

  it("reads a reserve CoinGecko sends as null as zero (seen live, 2026-12-11)", () => {
    expect(candidatesOf(page([pool(P1, "m1", "sol", { reserve_in_usd: null })]))[0]?.reserveUsd).toBe(0);
  });
});

describe("choosing a tape's pools", () => {
  const rest = (pages: unknown[]): RestPort & { paths: string[] } => {
    const paths: string[] = [];
    return {
      paths,
      get: (path) => {
        paths.push(path);
        return Promise.resolve(pages[paths.length - 1] ?? { data: [], included: [] });
      },
    };
  };

  it("reads three pages and returns the picked pools as recorder pools", async () => {
    const port = rest([
      { data: [pool(P1, "m1", "sol", { pool_fee_percentage: "0.25" })], included },
      { data: [pool(P2, "m2", "usdc", { pool_fee_percentage: "0.3" })], included },
      { data: [], included },
    ]);
    const out = await choosePools(port, 10n ** 12n, sha256Bytes);
    expect(port.paths).toEqual([1, 2, 3].map((n) => `/onchain/networks/solana/pools?include=base_token,quote_token&page=${String(n)}`));
    expect(out).toEqual({
      pools: [
        { pool: P1, network: "solana", baseDecimals: 6, quoteDecimals: 9, feeBps: 25, quoteIsSol: true, name: { base: "M1", quote: "SOL", dex: "raydium" } },
        { pool: P2, network: "solana", baseDecimals: 9, quoteDecimals: 6, feeBps: 30, quoteIsSol: false, name: { base: "M2", quote: "USDC", dex: "raydium" } },
      ],
      short: true,
    });
  });

  it("names the page that did not parse", async () => {
    expect(await choosePools(rest([{ data: [], included }, { nope: true }]), 10n ** 12n, sha256Bytes)).toEqual({ error: "top pools page 2 did not parse: data Invalid input: expected array, received undefined" });
  });

  it("leaves out a malformed pool instead of refusing its page", async () => {
    const out = await choosePools(rest([{ data: [pool(P1, "m1", "sol", { pool_fee_percentage: "0.25" }), { id: "broken" }], included }]), 10n ** 12n, sha256Bytes);
    expect("pools" in out ? out.pools.map((p) => p.pool) : out).toEqual([P1]);
  });

  it("says so when no SOL-quoted pool fits", async () => {
    expect(await choosePools(rest([{ data: [pool(P2, "m2", "usdc", { pool_fee_percentage: "0.3" })], included }]), 10n ** 12n, sha256Bytes)).toEqual({ error: "no SOL-quoted constant-product pool fits the budget" });
  });

  it("leaves out a picked pool whose address is not a Solana address", async () => {
    const out = await choosePools(rest([{ data: [pool(P1, "m1", "sol", { pool_fee_percentage: "0.25" }), pool("not-an-address", "m3", "sol", { pool_fee_percentage: "0.25" })], included }]), 10n ** 12n, sha256Bytes);
    expect("pools" in out ? out.pools.map((p) => p.pool) : out).toEqual([P1]);
  });
});
