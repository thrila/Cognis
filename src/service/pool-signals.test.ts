import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PoolKind, PoolQuote, PoolVenue } from "../core/pool-edge.js";
import { fixedClock } from "../platform/clock.js";
import { PLANNED_POOL_ADAPTERS, type PoolAdapter } from "../platform/pool-adapters.js";
import { PoolFeedError } from "../platform/pool-feed.js";
import { MAX_POOLS_SHOWN, POOL_EDGE_NOTE, PoolEdgeInput, PoolSignalService, type PoolEdgeResult } from "./pool-signals.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const AT = 1_700_000_000_000;

const pool = (over: Partial<PoolQuote> = {}): PoolQuote => ({
  venue: "meteora",
  pool: "A".repeat(32),
  kind: "dlmm",
  baseMint: SOL,
  quoteMint: USDC,
  baseSymbol: "SOL",
  quoteSymbol: "USDC",
  price: 100,
  feeBps: 10,
  liquidityUsd: 1_000_000,
  volume24hUsd: 250_000,
  binStep: 10,
  ...over,
});

const input = (over: Partial<Record<string, unknown>> = {}) => PoolEdgeInput.parse({ base: SOL, quote: USDC, ...over });

const answer = (value: readonly PoolQuote[] | Error) => async () => {
  if (value instanceof Error) throw value;
  return [...value];
};

const service = (meteora: readonly PoolQuote[] | Error, raydium: readonly PoolQuote[] | Error, seen: { m?: [string, string, number | undefined]; r?: [string, string, number | undefined] } = {}) =>
  new PoolSignalService({
    adapters: [
      {
        id: "meteora",
        label: "Meteora DLMM",
        status: "ready",
        kinds: ["dlmm"],
        pools: (b, q, l) => {
          seen.m = [b, q, l];
          return answer(meteora)();
        },
      },
      {
        id: "raydium",
        label: "Raydium v3",
        status: "ready",
        kinds: ["clmm", "cpmm", "amm"],
        pools: (b, q, l) => {
          seen.r = [b, q, l];
          return answer(raydium)();
        },
      },
      ...PLANNED_POOL_ADAPTERS,
    ],
    clock: fixedClock(AT),
  });

const okValue = (r: Awaited<ReturnType<PoolSignalService["edge"]>>): PoolEdgeResult => {
  if (!r.ok) throw new Error("expected ok, got " + r.error.message);
  return r.value;
};

describe("PoolEdgeInput", () => {
  it("defaults the liquidity floor and spread, and refuses bad mints or ranges", () => {
    expect(input()).toEqual({ base: SOL, quote: USDC, min_liquidity_usd: 10_000, min_volume_24h_usd: 1_000, half_spread_bps: 25 });
    expect(() => input({ quote: SOL })).toThrow("two different mints");
    expect(() => input({ base: "not-a-mint" })).toThrow("a Solana token address");
    expect(() => input({ min_liquidity_usd: -1 })).toThrow();
    expect(() => input({ min_liquidity_usd: 1e12 + 1 })).toThrow();
    expect(() => input({ min_volume_24h_usd: -1 })).toThrow();
    expect(() => input({ min_volume_24h_usd: 1e12 + 1 })).toThrow();
    expect(() => input({ half_spread_bps: 0 })).toThrow();
    expect(() => input({ half_spread_bps: 2_001 })).toThrow();
    expect(() => input({ extra: 1 })).toThrow();
    expect(input({ min_liquidity_usd: 0, min_volume_24h_usd: 0, half_spread_bps: 2_000 })).toMatchObject({ min_liquidity_usd: 0, min_volume_24h_usd: 0, half_spread_bps: 2_000 });
  });
});

describe("PoolSignalService.edge", () => {
  it("merges both venues, filters by liquidity, and reports fair price, quote and edges", async () => {
    const seen: { m?: [string, string, number | undefined]; r?: [string, string, number | undefined] } = {};
    const meta = [pool({ venue: "meteora", pool: "M", price: 58.8, feeBps: 4, liquidityUsd: 2_000_000 }), pool({ pool: "tiny", liquidityUsd: 5_000 }), pool({ pool: "stale", price: 109.5, liquidityUsd: 500_000, volume24hUsd: 0 })];
    const ray = [pool({ venue: "raydium", pool: "R", kind: "clmm", price: 58.5, feeBps: 20, liquidityUsd: 1_000_000, binStep: null }), pool({ venue: "raydium", pool: "R2", kind: "cpmm", price: 58.6, feeBps: 4, liquidityUsd: 200_000, binStep: null })];
    const r = okValue(await service(meta, ray, seen).edge(input()));
    expect(seen.m).toEqual([SOL, USDC, 12]);
    expect(seen.r).toEqual([SOL, USDC, 12]);
    expect(r.base).toBe(SOL);
    expect(r.quote).toBe(USDC);
    expect(r.pair).toBe("SOL/USDC");
    expect(r.at).toBe(AT);
    expect(r.unavailable).toEqual([]);
    expect(r.note).toBe(POOL_EDGE_NOTE);
    expect(r.pools.map((p) => p.pool)).toEqual(["M", "R", "R2"]);
    expect(r.pools[0]).toEqual({ venue: "meteora", pool: "M", kind: "dlmm", price: 58.8, fee_bps: 4, liquidity_usd: 2_000_000, volume_24h_usd: 250_000, bin_step: 10, deviation_bps: 18 });
    expect(r.pools[1]?.kind).toBe("clmm");
    expect(r.pools[1]?.bin_step).toBeNull();
    const fair = r.fair_price ?? 0;
    expect(fair).toBeGreaterThan(58.5);
    expect(fair).toBeLessThan(58.8);
    expect(r.mm_quote?.half_spread_bps).toBe(25);
    expect(r.mm_quote?.bid).toBeLessThan(fair);
    expect(r.mm_quote?.ask).toBeGreaterThan(fair);
    expect(r.edges.length).toBeLessThanOrEqual(5);
    expect(r.edges[0]).toEqual({ buy: { venue: "raydium", pool: "R" }, sell: { venue: "meteora", pool: "M" }, gross_bps: 51, fee_bps: 24, net_bps: 27, profitable: true });
    for (const e of r.edges) {
      expect(e.net_bps).toBe(e.gross_bps - e.fee_bps);
      expect(e.profitable).toBe(e.net_bps > 0);
    }
    expect(r.pools.map((p) => p.pool)).not.toContain("stale");
    const all = okValue(await service(meta, ray).edge(input({ min_volume_24h_usd: 0 })));
    expect(all.pools.map((p) => p.pool)).toEqual(["M", "R", "stale", "R2"]);
    expect(all.pools[2]?.deviation_bps).toBeGreaterThan(6_000);
  });

  it("shows at most 12 pools, deepest first, and uses the requested liquidity floor and spread", async () => {
    const many = (venue: PoolVenue, kind: PoolKind): PoolQuote[] =>
      Array.from({ length: 10 }, (_, i) => pool({ venue, kind, pool: `${venue}-${String(i).padStart(2, "0")}`, liquidityUsd: (i + 1) * 1_000_000, price: 100 + i, binStep: kind === "dlmm" ? 5 : null }));
    const r = okValue(await service(many("meteora", "dlmm"), many("raydium", "clmm")).edge(input({ min_liquidity_usd: 5_000_000, half_spread_bps: 50 })));
    expect(r.pools).toHaveLength(MAX_POOLS_SHOWN);
    expect(r.pools.every((p) => p.liquidity_usd >= 5_000_000)).toBe(true);
    for (let i = 1; i < r.pools.length; i++) expect((r.pools[i - 1]?.liquidity_usd ?? 0) >= (r.pools[i]?.liquidity_usd ?? 0)).toBe(true);
    expect(r.mm_quote?.half_spread_bps).toBe(50);
    expect(r.edges).toHaveLength(5);
  });

  it("keeps the other venue when one fails, and replaces its reason safely", async () => {
    const ray = [pool({ venue: "raydium", pool: "R", kind: "clmm", price: 58.5, feeBps: 20, binStep: null })];
    const one = okValue(await service(new PoolFeedError("Meteora answered 503"), ray).edge(input()));
    expect(one.pools.map((p) => p.pool)).toEqual(["R"]);
    expect(one.unavailable).toEqual([{ venue: "meteora", reason: "Meteora answered 503" }]);

    const url = "https://secret.example/api?key=abc";
    const two = okValue(await service(new Error(`fetch ${url} failed`), ray).edge(input()));
    expect(two.unavailable).toEqual([{ venue: "meteora", reason: "the feed could not be reached" }]);
    expect(JSON.stringify(two)).not.toContain("secret.example");
  });

  it("fails with not_found and a fix when no usable pool remains", async () => {
    const none = await service([], []).edge(input());
    expect(none.ok).toBe(false);
    if (none.ok) return;
    expect(none.error.code).toBe("not_found");
    expect(none.error.message).toContain("10000");
    expect(none.error.message).toContain("1000");
    expect(none.error.fix).toContain("min_liquidity_usd");
    expect(none.error.fix).toContain("min_volume_24h_usd");

    const down = await service(new PoolFeedError("Meteora answered 500"), new Error("offline")).edge(input({ min_liquidity_usd: 500 }));
    expect(down.ok).toBe(false);
    if (down.ok) return;
    expect(down.error.code).toBe("not_found");
    expect(down.error.message).toContain("meteora: Meteora answered 500");
    expect(down.error.message).toContain("raydium: the feed could not be reached");
    expect(down.error.message).toContain("500");

    const tooSmall = await service([pool({ liquidityUsd: 9_999 })], []).edge(input());
    expect(tooSmall.ok).toBe(false);
    if (!tooSmall.ok) expect(tooSmall.error.code).toBe("not_found");
    const tooQuiet = await service([pool({ liquidityUsd: 50_000, volume24hUsd: 999 })], []).edge(input());
    expect(tooQuiet.ok).toBe(false);
    const justEnough = await service([pool({ liquidityUsd: 10_000, volume24hUsd: 1_000 })], []).edge(input());
    expect(justEnough.ok).toBe(true);
    const bad = await service([pool({ price: Number.NaN }), pool({ feeBps: -1 })], []).edge(input());
    expect(bad.ok).toBe(false);
  });

  it("counts a repeated reading of the same pool once, but the same address on two venues twice", async () => {
    const a = pool({ venue: "meteora", pool: "same", price: 100, liquidityUsd: 1_000_000 });
    const dup = pool({ venue: "meteora", pool: "same", price: 90, liquidityUsd: 5_000_000 });
    const b = pool({ venue: "raydium", pool: "same", kind: "clmm", price: 110, liquidityUsd: 1_000_000, binStep: null });
    const r = okValue(await service([a, dup], [b]).edge(input()));
    expect(r.pools.map((p) => [p.venue, p.pool, p.price])).toEqual([
      ["meteora", "same", 100],
      ["raydium", "same", 110],
    ]);
    expect(r.fair_price).toBe(105);
  });

  it("MN-PA-2: a new ready pool adapter is used with no change to the signal service", async () => {
    const extra = [pool({ venue: "orca", pool: "O", kind: "clmm", price: 59, feeBps: 4, liquidityUsd: 1_500_000, binStep: null })];
    let asked = 0;
    const svc = new PoolSignalService({
      adapters: [
        { id: "orca", label: "Orca", status: "ready", kinds: ["clmm"], pools: () => { asked += 1; return Promise.resolve(extra); } },
        ...PLANNED_POOL_ADAPTERS.filter((a) => a.id !== "orca"),
      ],
      clock: fixedClock(AT),
    });
    const r = okValue(await svc.edge(input()));
    expect(asked).toBe(1);
    expect(r.pools.map((p) => [p.venue, p.pool])).toEqual([["orca", "O"]]);
    expect(r.unavailable).toEqual([]);
  });

  it("gives the same answer to concurrent calls under any interleaving", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (s) => {
        const meta = [pool({ venue: "meteora", pool: "M", price: 58.8, feeBps: 4, liquidityUsd: 2_000_000 })];
        const ray = [pool({ venue: "raydium", pool: "R", kind: "clmm", price: 58.5, feeBps: 20, liquidityUsd: 1_000_000, binStep: null })];
        const adapters: PoolAdapter[] = [
          { id: "meteora", label: "Meteora DLMM", status: "ready", kinds: ["dlmm"], pools: () => s.schedule(Promise.resolve(meta)) },
          { id: "raydium", label: "Raydium v3", status: "ready", kinds: ["clmm"], pools: () => s.schedule(Promise.resolve(ray)) },
        ];
        const svc = new PoolSignalService({ adapters, clock: fixedClock(AT) });
        const calls = Promise.all([svc.edge(input()), svc.edge(input({ half_spread_bps: 40 }))]);
        const results = await s.waitFor(calls);
        const [a, b] = results;
        if (!a?.ok || !b?.ok) throw new Error("expected both to succeed");
        expect(a.value.pools).toEqual(b.value.pools);
        expect(a.value.fair_price).toBe(b.value.fair_price);
        expect(a.value.mm_quote?.half_spread_bps).toBe(25);
        expect(b.value.mm_quote?.half_spread_bps).toBe(40);
      }),
      { numRuns: 50 },
    );
  });
});

describe("PoolSignalService invariants (MN-PS-2 to MN-PS-5)", () => {
  const venue = fc.constantFrom<PoolVenue>("meteora", "raydium");
  const kind = fc.constantFrom<PoolKind>("dlmm", "clmm", "amm", "cpmm");
  const positive = fc.double({ min: 1e-12, max: 1e12, noNaN: true, noDefaultInfinity: true });
  const nonNegative = fc.double({ min: 0, max: 1e12, noNaN: true, noDefaultInfinity: true });
  const quoteArb: fc.Arbitrary<PoolQuote> = fc.record({
    venue,
    pool: fc.integer({ min: 0, max: 30 }).map((n) => `p${String(n).padStart(2, "0")}`),
    kind,
    price: positive,
    feeBps: fc.integer({ min: 0, max: 10_000 }),
    liquidityUsd: nonNegative,
    volume24hUsd: nonNegative,
    binStep: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
  }).map((r) => pool(r));

  // Invariant: a call succeeds exactly when some usable pool meets the liquidity floor; the
  // shown pools are distinct, within 12, at or above the floor and deepest first; the quote
  // brackets the fair price; edges are few and internally consistent; a failed venue is listed.
  it("holds over random pool sets, floors and spreads", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(quoteArb, { maxLength: 8 }),
        fc.array(quoteArb, { maxLength: 8 }),
        fc.double({ min: 0, max: 1e12, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1e12, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 1, max: 2_000, noNaN: true, noDefaultInfinity: true }),
        fc.boolean(),
        async (ma, ra, floor, volFloor, spread, metaDown) => {
          const svc = service(metaDown ? new PoolFeedError("Meteora answered 500") : ma, ra);
          const r = await svc.edge(input({ min_liquidity_usd: floor, min_volume_24h_usd: volFloor, half_spread_bps: spread }));
          const usable = (metaDown ? ra : [...ma, ...ra]).filter((p) => p.price > 0 && Number.isFinite(p.price) && p.feeBps <= 10_000 && p.liquidityUsd >= floor && p.volume24hUsd >= volFloor);
          if (usable.length === 0) {
            expect(r.ok).toBe(false);
            return;
          }
          const v = okValue(r);
          expect(v.pools.length).toBeGreaterThan(0);
          expect(v.pools.length).toBeLessThanOrEqual(MAX_POOLS_SHOWN);
          expect(new Set(v.pools.map((p) => `${p.venue}:${p.pool}`)).size).toBe(v.pools.length);
          expect(v.pools.every((p) => p.liquidity_usd >= floor && p.volume_24h_usd >= volFloor && p.price > 0 && Number.isInteger(p.fee_bps))).toBe(true);
          for (let i = 1; i < v.pools.length; i++) expect((v.pools[i - 1]?.liquidity_usd ?? 0) >= (v.pools[i]?.liquidity_usd ?? 0)).toBe(true);
          const fair = v.fair_price;
          if (fair === null) throw new Error("fair price missing with pools shown");
          expect(fair).toBeGreaterThanOrEqual(Math.min(...v.pools.map((p) => p.price)));
          expect(fair).toBeLessThanOrEqual(Math.max(...v.pools.map((p) => p.price)));
          expect(v.mm_quote).not.toBeNull();
          if (v.mm_quote !== null) {
            expect(v.mm_quote.half_spread_bps).toBe(spread);
            expect(v.mm_quote.bid).toBeLessThanOrEqual(fair);
            expect(v.mm_quote.ask).toBeGreaterThanOrEqual(fair);
          }
          expect(v.edges.length).toBeLessThanOrEqual(5);
          for (const e of v.edges) {
            expect(e.net_bps).toBe(e.gross_bps - e.fee_bps);
            expect(e.profitable).toBe(e.net_bps > 0);
            expect(`${e.buy.venue}:${e.buy.pool}`).not.toBe(`${e.sell.venue}:${e.sell.pool}`);
          }
          expect(v.unavailable).toEqual(metaDown ? [{ venue: "meteora", reason: "Meteora answered 500" }] : []);
        },
      ),
      { numRuns: 150 },
    );
  });
});
