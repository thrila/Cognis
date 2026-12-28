import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { crossEdges, deviationBps, fairPrice, isUsable, MAX_EDGES, MAX_FEE_BPS, quoteAround, type PoolKind, type PoolQuote, type PoolVenue } from "./pool-edge.js";

const venue = fc.constantFrom<PoolVenue>("meteora", "raydium");
const kind = fc.constantFrom<PoolKind>("dlmm", "clmm", "amm", "cpmm");
const positive = fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true, noDefaultInfinity: true });
const nonNegative = fc.double({ min: 0, max: Number.MAX_VALUE, noNaN: true, noDefaultInfinity: true });

const pool = (over: Partial<PoolQuote> = {}): PoolQuote => ({
  venue: "meteora",
  pool: "poolA",
  kind: "dlmm",
  baseMint: "BASE",
  quoteMint: "QUOTE",
  baseSymbol: "SOL",
  quoteSymbol: "USDC",
  price: 100,
  feeBps: 10,
  liquidityUsd: 1_000_000,
  volume24hUsd: 250_000,
  binStep: 10,
  ...over,
});

// Pool ids differ per venue so a same-address pool on two venues is still two pools.
const poolArb: fc.Arbitrary<PoolQuote> = fc
  .record({
    venue,
    pool: fc.string({ minLength: 1, maxLength: 4 }),
    kind,
    price: positive,
    feeBps: fc.integer({ min: 0, max: MAX_FEE_BPS }),
    liquidityUsd: nonNegative,
    volume24hUsd: nonNegative,
    binStep: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
  })
  .map((r) => pool(r));

const weird = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -Number.MIN_VALUE, 1.5);
const messyPoolArb: fc.Arbitrary<PoolQuote> = fc.oneof(
  poolArb,
  weird.map((v) => pool({ price: v })),
  weird.map((v) => pool({ liquidityUsd: v })),
  weird.map((v) => pool({ volume24hUsd: v })),
  fc.constantFrom(-1, 10_001, 10.5, Number.NaN).map((v) => pool({ feeBps: v })),
).chain((p) => fc.constant(p));

describe("isUsable (SPEC Pool signals)", () => {
  // Invariant: a pool is usable exactly when its price is finite and positive, its fee is a
  // whole number of basis points in 0..10000, and its liquidity and volume are finite and not negative.
  it("accepts exactly the readings with finite, in-range numbers", () => {
    const ref = (p: PoolQuote): boolean =>
      Number.isFinite(p.price) && p.price > 0 && Number.isInteger(p.feeBps) && p.feeBps >= 0 && p.feeBps <= MAX_FEE_BPS && Number.isFinite(p.liquidityUsd) && p.liquidityUsd >= 0 && Number.isFinite(p.volume24hUsd) && p.volume24hUsd >= 0;
    fc.assert(
      fc.property(messyPoolArb, (p) => {
        expect(isUsable(p)).toBe(ref(p));
      }),
      { numRuns: 400 },
    );
  });
  it("rejects each bad field on its own", () => {
    for (const bad of [pool({ price: 0 }), pool({ price: Number.NaN }), pool({ feeBps: -1 }), pool({ feeBps: 10_001 }), pool({ feeBps: 1.5 }), pool({ liquidityUsd: -1 }), pool({ volume24hUsd: Number.POSITIVE_INFINITY })]) {
      expect(isUsable(bad)).toBe(false);
    }
    expect(isUsable(pool())).toBe(true);
    expect(isUsable(pool({ feeBps: 0, liquidityUsd: 0, volume24hUsd: 0 }))).toBe(true);
    expect(isUsable(pool({ feeBps: MAX_FEE_BPS }))).toBe(true);
  });
});

describe("fairPrice (MN-PS-3)", () => {
  // Invariant: the fair price is null exactly when no pool is usable; otherwise it is finite
  // and lies between the smallest and largest usable pool price.
  it("is null exactly when no usable pool exists", () => {
    fc.assert(
      fc.property(fc.array(poolArb, { maxLength: 8 }), (pools) => {
        const usable = pools.filter(isUsable);
        const fair = fairPrice(pools);
        if (usable.length === 0) {
          expect(fair).toBeNull();
        } else {
          expect(fair).not.toBeNull();
          const prices = usable.map((p) => p.price);
          expect(fair).toBeGreaterThanOrEqual(Math.min(...prices));
          expect(fair).toBeLessThanOrEqual(Math.max(...prices));
          expect(Number.isFinite(fair)).toBe(true);
        }
      }),
      { numRuns: 400 },
    );
  });
  it("weights by liquidity, and weights equally when every pool has none", () => {
    expect(fairPrice([pool({ pool: "A", price: 2, liquidityUsd: 1 }), pool({ pool: "B", price: 4, liquidityUsd: 3 })])).toBe(3.5);
    expect(fairPrice([pool({ pool: "A", price: 2, liquidityUsd: 0 }), pool({ pool: "B", price: 4, liquidityUsd: 0 })])).toBe(3);
    expect(fairPrice([pool({ pool: "A", price: 2, liquidityUsd: 0 }), pool({ pool: "B", price: 5, liquidityUsd: 7 })])).toBe(5);
  });
  it("leaves out unusable pools and handles extreme prices without overflow", () => {
    expect(fairPrice([pool({ pool: "ok", price: 10 }), pool({ pool: "neg", price: -5 }), pool({ pool: "inf", price: Number.POSITIVE_INFINITY }), pool({ pool: "nan", price: Number.NaN })])).toBe(10);
    expect(fairPrice([])).toBeNull();
    expect(fairPrice([pool({ pool: "A", price: Number.MAX_VALUE, liquidityUsd: Number.MAX_VALUE }), pool({ pool: "B", price: Number.MAX_VALUE, liquidityUsd: Number.MAX_VALUE })])).toBe(Number.MAX_VALUE);
    // A tiny pool next to a huge one barely moves the fair price; both are still in range.
    const fair = fairPrice([pool({ pool: "A", price: 1, liquidityUsd: Number.MIN_VALUE }), pool({ pool: "B", price: 2, liquidityUsd: Number.MAX_VALUE })]);
    expect(fair).toBeGreaterThanOrEqual(1);
    expect(fair).toBeLessThanOrEqual(2);
  });
});

describe("deviationBps", () => {
  // Invariant: accepted prices give an exact integer in safe range, zero when equal to fair,
  // and positive exactly when above fair.
  it("measures distance from fair in whole basis points", () => {
    expect(deviationBps(101, 100)).toBe(100);
    expect(deviationBps(99, 100)).toBe(-100);
    expect(deviationBps(100, 100)).toBe(0);
    expect(deviationBps(0, 1)).toBeNull();
    expect(deviationBps(1, 0)).toBeNull();
    expect(deviationBps(Number.NaN, 1)).toBeNull();
    expect(deviationBps(1, Number.POSITIVE_INFINITY)).toBeNull();
  });
  it("never leaves the safe integer range", () => {
    fc.assert(
      fc.property(positive, positive, (price, fair) => {
        const d = deviationBps(price, fair);
        expect(d).not.toBeNull();
        expect(Number.isSafeInteger(d)).toBe(true);
        if (price === fair) expect(d).toBe(0);
        if (d !== 0 && d !== null) expect(Math.sign(d)).toBe(Math.sign(price - fair));
      }),
      { numRuns: 400 },
    );
  });
  it("caps an overflowing ratio at the safe integer limit", () => {
    expect(deviationBps(Number.MAX_VALUE, Number.MIN_VALUE)).toBe(Number.MAX_SAFE_INTEGER);
    expect(deviationBps(Number.MIN_VALUE, Number.MAX_VALUE)).toBe(-10_000);
  });
});

describe("crossEdges (MN-PS-2, MN-PS-4)", () => {
  // Invariant: every edge joins two distinct pools (a pool with the same venue and id is not a
  // cross), both usable; net = gross - fee; profitable iff net > 0; edges are ordered by net
  // then gross; at most the requested number (up to MAX_EDGES) and never more than all pairs.
  it("keeps every edge consistent and ordered", () => {
    fc.assert(
      fc.property(fc.array(poolArb, { maxLength: 6 }), fc.integer({ min: -2, max: 12 }), (pools, keep) => {
        const edges = crossEdges(pools, keep);
        const usable = pools.filter(isUsable);
        const pairs = usable.reduce((n, a) => n + usable.filter((b) => a !== b && !(a.venue === b.venue && a.pool === b.pool)).length, 0);
        expect(edges.length).toBeLessThanOrEqual(Math.max(0, Math.min(MAX_EDGES, pairs)));
        expect(edges.length).toBeLessThanOrEqual(keep > 0 ? Math.min(MAX_EDGES, Math.trunc(keep)) : 0);
        for (const e of edges) {
          expect(isUsable(e.buy)).toBe(true);
          expect(isUsable(e.sell)).toBe(true);
          expect(e.buy === e.sell).toBe(false);
          expect(e.buy.venue === e.sell.venue && e.buy.pool === e.sell.pool).toBe(false);
          expect(e.feeBps).toBe(e.buy.feeBps + e.sell.feeBps);
          expect(e.netBps).toBe(e.grossBps - e.feeBps);
          expect(e.profitable).toBe(e.netBps > 0);
          expect(Number.isSafeInteger(e.grossBps)).toBe(true);
          expect(Number.isSafeInteger(e.netBps)).toBe(true);
        }
        for (let i = 1; i < edges.length; i++) {
          const prev = edges[i - 1];
          const cur = edges[i];
          if (prev === undefined || cur === undefined) continue;
          expect(prev.netBps > cur.netBps || (prev.netBps === cur.netBps && prev.grossBps >= cur.grossBps)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
  it("finds the hand-worked cross between a Meteora DLMM pool and a Raydium CLMM pool", () => {
    const meta = pool({ venue: "meteora", pool: "M", price: 58.8, feeBps: 4, liquidityUsd: 2_000_000 });
    const ray = pool({ venue: "raydium", pool: "R", kind: "clmm", price: 58.5, feeBps: 20, liquidityUsd: 1_000_000, binStep: null });
    expect(fairPrice([meta, ray])).toBeCloseTo(58.7, 12);
    expect(deviationBps(58.8, 58.7)).toBe(17);
    expect(deviationBps(58.5, 58.7)).toBe(-34);
    const [best, second] = crossEdges([meta, ray]);
    expect(best?.buy.pool).toBe("R");
    expect(best?.sell.pool).toBe("M");
    expect(best?.grossBps).toBe(51);
    expect(best?.feeBps).toBe(24);
    expect(best?.netBps).toBe(27);
    expect(best?.profitable).toBe(true);
    expect(second?.buy.pool).toBe("M");
    expect(second?.sell.pool).toBe("R");
    expect(second?.grossBps).toBe(-51);
    expect(second?.netBps).toBe(-75);
    expect(second?.profitable).toBe(false);
  });
  it("never crosses a pool with itself, even when the same address appears on another venue", () => {
    const a = pool({ venue: "meteora", pool: "same", price: 1 });
    const b = pool({ venue: "raydium", pool: "same", price: 2 });
    expect(crossEdges([a, a, b]).map((e) => [e.buy.venue, e.sell.venue])).toEqual([
      ["meteora", "raydium"],
      ["raydium", "meteora"],
    ]);
    expect(crossEdges([a, a], 5)).toEqual([]);
  });
  it("breaks ties by buy pool, then sell pool, then venue, deepest first", () => {
    const l1 = pool({ venue: "meteora", pool: "a", price: 100, feeBps: 0 });
    const l2 = pool({ venue: "raydium", pool: "a", price: 100, feeBps: 0 });
    const l3 = pool({ venue: "meteora", pool: "b", price: 100, feeBps: 0 });
    const h1 = pool({ venue: "meteora", pool: "c", price: 101, feeBps: 0 });
    const h2 = pool({ venue: "raydium", pool: "c", price: 101, feeBps: 0 });
    const h3 = pool({ venue: "meteora", pool: "d", price: 101, feeBps: 0 });
    const expected = [
      "meteora:a->meteora:c",
      "meteora:a->raydium:c",
      "meteora:a->meteora:d",
      "raydium:a->meteora:c",
      "raydium:a->raydium:c",
      "raydium:a->meteora:d",
      "meteora:b->meteora:c",
      "meteora:b->raydium:c",
      "meteora:b->meteora:d",
    ];
    // Several input orders, so every pair is compared both ways by the sort.
    for (const input of [
      [h3, l2, h1, l3, h2, l1],
      [h3, h2, h1, l3, l2, l1],
      [l1, l2, l3, h1, h2, h3],
      [l3, h3, l1, h1, l2, h2],
      [h1, h3, l2, l1, h2, l3],
    ]) {
      const edges = crossEdges(input, 10);
      expect(edges).toHaveLength(10);
      expect(edges.slice(0, 9).map((e) => `${e.buy.venue}:${e.buy.pool}->${e.sell.venue}:${e.sell.pool}`)).toEqual(expected);
      expect(edges[9]).toMatchObject({ buy: { venue: "meteora", pool: "a" }, sell: { venue: "raydium", pool: "a" }, netBps: 0 });
    }
  });
  it("orders equal net by bigger gross first, and calls a zero net not profitable", () => {
    const x = pool({ pool: "X", price: 100, feeBps: 0 });
    const y = pool({ pool: "Y", price: 101, feeBps: 10 });
    const p = pool({ pool: "P", price: 200, feeBps: 10 });
    const q = pool({ pool: "Q", price: 202.2, feeBps: 10 });
    const tied = crossEdges([x, y, p, q], 10).filter((e) => e.netBps === 90);
    expect(tied.map((e) => [e.buy.pool, e.sell.pool, e.grossBps, e.feeBps])).toEqual([
      ["P", "Q", 110, 20],
      ["X", "Y", 100, 10],
    ]);
    const zero = crossEdges([pool({ pool: "buy", price: 100, feeBps: 50 }), pool({ pool: "sell", price: 101, feeBps: 50 })], 1)[0];
    expect(zero).toMatchObject({ grossBps: 100, feeBps: 100, netBps: 0, profitable: false });
    const a = pool({ pool: "a", price: 100, feeBps: 0 });
    const b = pool({ pool: "b", price: 101, feeBps: 0 });
    expect(crossEdges([a, b], 1)[0]?.profitable).toBe(true);
  });
  it("drops unusable pools and keeps extreme ratios exact", () => {
    const low = pool({ venue: "meteora", pool: "low", price: Number.MIN_VALUE, feeBps: 0 });
    const high = pool({ venue: "raydium", pool: "high", price: Number.MAX_VALUE, feeBps: 10_000 });
    const bad = pool({ pool: "bad", price: Number.NaN });
    const [best] = crossEdges([low, high, bad], 1);
    expect(best?.grossBps).toBe(Number.MAX_SAFE_INTEGER);
    expect(best?.feeBps).toBe(10_000);
    expect(best?.netBps).toBe(Number.MAX_SAFE_INTEGER - 10_000);
    expect(best?.profitable).toBe(true);
  });
});

describe("quoteAround (MN-PS-3)", () => {
  // Invariant: for a finite positive fair price and a spread in (0, 5000], bid <= fair <= ask,
  // both finite and non-negative; anything else is refused.
  it("brackets fair with a symmetric quote", () => {
    expect(quoteAround(100, 25)).toEqual({ bid: 99.75, ask: 100.25 });
    expect(quoteAround(100, 5_000)).toEqual({ bid: 50, ask: 150 });
    for (const bad of [
      quoteAround(0, 25),
      quoteAround(-1, 25),
      quoteAround(Number.NaN, 25),
      quoteAround(Number.POSITIVE_INFINITY, 25),
      quoteAround(100, 0),
      quoteAround(100, -1),
      quoteAround(100, 5_001),
      quoteAround(100, Number.NaN),
    ]) {
      expect(bad).toBeNull();
    }
  });
  it("holds for every accepted input, including extremes", () => {
    fc.assert(
      fc.property(positive, fc.double({ min: 1, max: 5_000, noNaN: true, noDefaultInfinity: true }), (fair, spread) => {
        const q = quoteAround(fair, spread);
        expect(q).not.toBeNull();
        if (q === null) return;
        expect(q.bid).toBeGreaterThanOrEqual(0);
        expect(q.bid).toBeLessThanOrEqual(fair);
        expect(q.ask).toBeGreaterThanOrEqual(fair);
        expect(Number.isFinite(q.ask)).toBe(true);
      }),
      { numRuns: 400 },
    );
  });
  it("caps the ask at the largest finite number instead of overflowing", () => {
    const q = quoteAround(Number.MAX_VALUE, 25);
    expect(q?.ask).toBe(Number.MAX_VALUE);
    expect(q?.bid).toBeGreaterThan(0);
  });
});
