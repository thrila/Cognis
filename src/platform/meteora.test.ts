import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PoolQuote } from "../core/pool-edge.js";
import { METEORA_LIMIT, newMeteora } from "./meteora.js";
import { PoolFeedError, type PoolFetch } from "./pool-feed.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const OTHER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

const token = (address: string) => ({ address, symbol: address === SOL ? "SOL" : address === USDC ? "USDC" : "OTHER", decimals: 6 });
const row = (over: Record<string, unknown> = {}) => ({
  address: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6",
  token_x: token(SOL),
  token_y: token(USDC),
  current_price: 58.8,
  tvl: 2_000_000,
  pool_config: { bin_step: 4, base_fee_pct: 0.04 },
  volume: { "24h": 8_700_000 },
  is_blacklisted: false,
  ...over,
});

const body = (rows: unknown[]) => ({ status: 200, json: () => Promise.resolve({ data: rows }) });
const urlOf = (u: string) => new URL(u);

/** A fake Meteora that answers the forward and reverse orientations from two lists. */
const feed = (forward: unknown[], reverse: unknown[], seen: string[] = []): PoolFetch => (url) => {
  seen.push(url);
  const filter = urlOf(url).searchParams.get("filter_by") ?? "";
  return Promise.resolve(body(filter.startsWith(`token_x=${SOL}`) ? forward : reverse));
};

describe("Meteora DLMM pool feed", () => {
  it("asks both orientations deepest first with the limit clamped", async () => {
    const seen: string[] = [];
    const m = newMeteora(feed([row()], [], seen));
    await m.pools(SOL, USDC, 0);
    await m.pools(SOL, USDC, 10_000);
    expect(seen).toHaveLength(4);
    const q1 = urlOf(seen[0] ?? "").searchParams;
    expect(q1.get("page_size")).toBe("1");
    expect(q1.get("sort_by")).toBe("tvl:desc");
    expect(q1.get("filter_by")).toBe(`token_x=${SOL} && token_y=${USDC}`);
    expect(urlOf(seen[1] ?? "").searchParams.get("filter_by")).toBe(`token_x=${USDC} && token_y=${SOL}`);
    const q2 = urlOf(seen[2] ?? "").searchParams;
    expect(q2.get("page_size")).toBe(String(METEORA_LIMIT));
  });

  it("normalises both orientations, converts fee percent to basis points and skips bad rows", async () => {
    const forward = [
      row(),
      row({ address: "BGm1tav58oGcsQJehL9WXBFXF7D27vZsKefj4xJKD5Y", current_price: 58.7, tvl: 100_000, pool_config: { bin_step: 10, base_fee_pct: 0.2 }, volume: { "24h": 5_000 } }),
      row({ address: "BVRbyLjjfSBcoyiYFuxbgKYnWuiFaF9CSXEa5vdSZ9Hh", is_blacklisted: true }),
      row({ address: "GJA5EuRNESccQ86yTzBNKNz2JxMZhW6Z6xbmQyk7mLjQ", current_price: -1 }),
      row({ address: "CgqwPLSFfht89pF5RSKGUUMFj5zRxoUt4861w2SkXaqY", pool_config: { bin_step: 4, base_fee_pct: "high" } }),
      row({ address: "HTvjzsfX3yU6BUodCjZ5vZkUrAxMDTrBs3CJaq43ashR", token_x: token(SOL), token_y: token(OTHER) }),
      row({ address: "not-base58" }),
      "nonsense",
    ];
    const reverse = [
      // mintA/mintB swapped: price is USDC per SOL upside down, so 1/price is USDC per SOL.
      row({ address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", token_x: token(USDC), token_y: token(SOL), current_price: 0.017, tvl: 1_500_000, pool_config: { bin_step: 20, base_fee_pct: 0.1 }, volume: { "24h": 1_000 } }),
      // The same pool twice is one pool.
      row({ address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", token_x: token(USDC), token_y: token(SOL), current_price: 0.016, tvl: 9_000_000 }),
      row({ address: "MISSING", token_x: token(OTHER), token_y: token(SOL) }),
    ];
    const pools = await newMeteora(feed(forward, reverse)).pools(SOL, USDC);
    expect(pools.map((p) => p.pool)).toEqual([
      "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6",
      "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
      "BGm1tav58oGcsQJehL9WXBFXF7D27vZsKefj4xJKD5Y",
    ]);
    const [first, inverted, third] = pools;
    expect(first).toEqual({ venue: "meteora", pool: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6", kind: "dlmm", baseMint: SOL, quoteMint: USDC, baseSymbol: "SOL", quoteSymbol: "USDC", price: 58.8, feeBps: 4, liquidityUsd: 2_000_000, volume24hUsd: 8_700_000, binStep: 4 });
    expect(inverted?.price).toBeCloseTo(1 / 0.017, 12);
    expect(inverted?.baseSymbol).toBe("SOL");
    expect(inverted?.quoteSymbol).toBe("USDC");
    expect(inverted?.feeBps).toBe(10);
    expect(inverted?.binStep).toBe(20);
    expect(inverted?.liquidityUsd).toBe(1_500_000);
    expect(third?.feeBps).toBe(20);
  });

  it("caps the answer at the limit, deepest first, ties by pool address", async () => {
    const tieA = row({ address: "A".repeat(32), tvl: 500 });
    const tieB = row({ address: "B".repeat(32), tvl: 500 });
    const big = row({ address: "C".repeat(32), tvl: 900 });
    const pools = await newMeteora(feed([tieB, big, tieA], [])).pools(SOL, USDC, 2);
    expect(pools.map((p) => p.pool)).toEqual(["C".repeat(32), "A".repeat(32)]);
  });

  // Invariant: for any answered row list, the feed never returns more than the limit, never
  // repeats a pool, and every pool is usable with positive price and fees in whole bps.
  it("returns usable, distinct pools within the limit", async () => {
    const price = fc.double({ min: 1e-6, max: 1e6, noNaN: true, noDefaultInfinity: true });
    const rowsArb = fc.array(
      fc.record({
        address: fc.string({ minLength: 32, maxLength: 32 }).map((s) => s.replace(/[^1-9A-HJ-NP-Za-km-z]/g, "A")),
        price,
        tvl: fc.double({ min: 0, max: 1e9, noNaN: true, noDefaultInfinity: true }),
        fee: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
        black: fc.boolean(),
      }),
      { maxLength: 8 },
    );
    await fc.assert(
      fc.asyncProperty(rowsArb, fc.integer({ min: -1, max: 30 }), async (rs, limit) => {
        const fakeRows = rs.map((r) => row({ address: r.address, current_price: r.price, tvl: r.tvl, pool_config: { bin_step: 1, base_fee_pct: r.fee }, is_blacklisted: r.black }));
        const m = newMeteora(feed(fakeRows, []));
        const pools: PoolQuote[] = await m.pools(SOL, USDC, limit);
        const want = Math.max(1, Math.min(METEORA_LIMIT, Math.trunc(limit)));
        expect(pools.length).toBeLessThanOrEqual(want);
        expect(new Set(pools.map((p) => p.pool)).size).toBe(pools.length);
        for (const p of pools) {
          expect(p.price).toBeGreaterThan(0);
          expect(Number.isInteger(p.feeBps) && p.feeBps >= 0 && p.feeBps <= 10_000).toBe(true);
          expect(p.venue).toBe("meteora");
        }
        for (let i = 1; i < pools.length; i++) expect((pools[i - 1]?.liquidityUsd ?? 0) >= (pools[i]?.liquidityUsd ?? 0)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("refuses a non-200, a malformed body or a body that is not JSON", async () => {
    await expect(newMeteora(() => Promise.resolve({ status: 500, json: () => Promise.resolve({ data: [] }) })).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Meteora answered 500"));
    await expect(newMeteora(() => Promise.resolve({ status: 200, json: () => Promise.resolve({ data: "nope" }) })).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Meteora answered 200"));
    await expect(newMeteora(() => Promise.resolve({ status: 200, json: () => Promise.reject(new Error("boom")) })).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Meteora answered 200"));
    await expect(newMeteora(() => Promise.reject(new Error("down"))).pools(SOL, USDC)).rejects.toThrow("down");
  });
});
