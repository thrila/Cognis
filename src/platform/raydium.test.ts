import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PoolQuote } from "../core/pool-edge.js";
import { PoolFeedError, type PoolFetch } from "./pool-feed.js";
import { newRaydium, RAYDIUM_LIMIT } from "./raydium.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const OTHER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const P1 = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";
const P2 = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";

const token = (address: string) => ({ address, symbol: address === SOL ? "SOL" : address === USDC ? "USDC" : "OTHER", decimals: 6 });
const row = (over: Record<string, unknown> = {}) => ({
  id: P1,
  type: "Concentrated",
  mintA: token(SOL),
  mintB: token(USDC),
  price: 58.76,
  feeRate: 0.0004,
  tvl: 5_700_000,
  day: { volume: 10_800_000 },
  ...over,
});

const feed = (rows: unknown[], seen: string[] = []): PoolFetch => (url) => {
  seen.push(url);
  return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, data: { data: rows } }) });
};

describe("Raydium v3 pool feed", () => {
  it("asks for both mints with the limit clamped and the sort given", async () => {
    const seen: string[] = [];
    const r = newRaydium(feed([], seen));
    await r.pools(SOL, USDC, -5);
    await r.pools(SOL, USDC, 1_000);
    expect(seen).toHaveLength(2);
    const q1 = new URL(seen[0] ?? "").searchParams;
    expect(q1.get("mint1")).toBe(SOL);
    expect(q1.get("mint2")).toBe(USDC);
    expect(q1.get("poolType")).toBe("all");
    expect(q1.get("pageSize")).toBe("1");
    expect(q1.get("page")).toBe("1");
    expect(new URL(seen[1] ?? "").searchParams.get("pageSize")).toBe(String(RAYDIUM_LIMIT));
  });

  it("reads both mint orders, maps pool kinds and fees, and skips rows it cannot trust", async () => {
    const rows = [
      row(),
      row({ id: P2, type: "Standard", mintA: token(USDC), mintB: token(SOL), price: 0.017, feeRate: 0.0025, tvl: 2_000_000, day: undefined }),
      row({ id: "A".repeat(32), type: "CPMM", price: 58.5, feeRate: 0.0025, tvl: 1_000_000 }),
      row({ id: "B".repeat(32), type: "Unknown" }),
      row({ id: "C".repeat(32), type: "Concentrated", feeRate: 2 }),
      row({ id: "D".repeat(32), type: "Concentrated", price: -1 }),
      row({ id: "E".repeat(32), type: "Concentrated", tvl: "lots" }),
      row({ id: "bad id", type: "Concentrated" }),
      "junk",
    ];
    const pools = await newRaydium(feed(rows)).pools(SOL, USDC);
    expect(pools.map((p) => p.pool)).toEqual([P1, P2, "A".repeat(32)]);
    expect(pools[0]).toEqual({ venue: "raydium", pool: P1, kind: "clmm", baseMint: SOL, quoteMint: USDC, baseSymbol: "SOL", quoteSymbol: "USDC", price: 58.76, feeBps: 4, liquidityUsd: 5_700_000, volume24hUsd: 10_800_000, binStep: null });
    const reversed = pools[1];
    expect(reversed?.kind).toBe("amm");
    expect(reversed?.price).toBeCloseTo(1 / 0.017, 12);
    expect(reversed?.baseSymbol).toBe("SOL");
    expect(reversed?.quoteSymbol).toBe("USDC");
    expect(reversed?.feeBps).toBe(25);
    expect(reversed?.volume24hUsd).toBe(0);
    expect(reversed?.binStep).toBeNull();
    expect(pools[2]?.kind).toBe("cpmm");
    expect(pools[2]?.volume24hUsd).toBe(10_800_000);
  });

  it("ignores a row for a third token and handles an empty answer", async () => {
    const third = row({ id: "A".repeat(32), mintA: token(SOL), mintB: token(OTHER) });
    expect(await newRaydium(feed([third])).pools(SOL, USDC)).toEqual([]);
    expect(await newRaydium(() => Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, data: null }) })).pools(SOL, USDC)).toEqual([]);
  });

  it("returns at most the limit, deepest first, ties by pool address", async () => {
    const rows = [row({ id: "B".repeat(32), tvl: 500 }), row({ id: "C".repeat(32), tvl: 900 }), row({ id: "A".repeat(32), tvl: 500 })];
    const pools = await newRaydium(feed(rows)).pools(SOL, USDC, 2);
    expect(pools.map((p) => p.pool)).toEqual(["C".repeat(32), "A".repeat(32)]);
  });

  // Invariant: whatever rows come back, the feed never returns more than the limit, never
  // repeats a pool, and every pool has a positive price, an integer fee in range and a known kind.
  it("returns usable, distinct pools within the limit", async () => {
    const rowsArb = fc.array(
      fc.record({
        id: fc.string({ minLength: 32, maxLength: 32 }).map((s) => s.replace(/[^1-9A-HJ-NP-Za-km-z]/g, "A")),
        type: fc.constantFrom("Concentrated", "Standard", "CPMM", "Unknown"),
        price: fc.double({ min: 1e-6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        fee: fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
        tvl: fc.double({ min: 0, max: 1e9, noNaN: true, noDefaultInfinity: true }),
        volume: fc.double({ min: 0, max: 1e9, noNaN: true, noDefaultInfinity: true }),
      }),
      { maxLength: 8 },
    );
    await fc.assert(
      fc.asyncProperty(rowsArb, fc.integer({ min: -1, max: 30 }), async (rs, limit) => {
        const fakeRows = rs.map((r) => row({ id: r.id, type: r.type, price: r.price, feeRate: r.fee, tvl: r.tvl, day: { volume: r.volume } }));
        const pools: PoolQuote[] = await newRaydium(feed(fakeRows)).pools(SOL, USDC, limit);
        const want = Math.max(1, Math.min(RAYDIUM_LIMIT, Math.trunc(limit)));
        expect(pools.length).toBeLessThanOrEqual(want);
        expect(new Set(pools.map((p) => p.pool)).size).toBe(pools.length);
        for (const p of pools) {
          expect(p.price).toBeGreaterThan(0);
          expect(p.kind === "clmm" || p.kind === "amm" || p.kind === "cpmm").toBe(true);
          expect(Number.isInteger(p.feeBps) && p.feeBps >= 0 && p.feeBps <= 10_000).toBe(true);
          expect(p.venue).toBe("raydium");
        }
        for (let i = 1; i < pools.length; i++) expect((pools[i - 1]?.liquidityUsd ?? 0) >= (pools[i]?.liquidityUsd ?? 0)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("refuses a non-200, an error body, a malformed body or a body that is not JSON", async () => {
    const answer = (status: number, body: unknown): PoolFetch => () => Promise.resolve({ status, json: () => Promise.resolve(body) });
    await expect(newRaydium(answer(429, {})).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Raydium answered 429"));
    await expect(newRaydium(answer(200, { success: false, data: { data: [] } })).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Raydium answered 200"));
    await expect(newRaydium(answer(200, { success: "yes" })).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Raydium answered 200"));
    await expect(newRaydium(answer(200, { success: true })).pools(SOL, USDC)).resolves.toEqual([]);
    await expect(newRaydium(() => Promise.resolve({ status: 200, json: () => Promise.reject(new Error("boom")) })).pools(SOL, USDC)).rejects.toThrow(new PoolFeedError("Raydium answered 200"));
    await expect(newRaydium(() => Promise.reject(new Error("down"))).pools(SOL, USDC)).rejects.toThrow("down");
  });
});
