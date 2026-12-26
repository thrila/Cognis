import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Candle } from "../model/venue.js";
import { decodeCandles, encodeCandles } from "./candle-codec.js";
import { basket, deepestFall, type Leg } from "./product.js";
import { rankScore } from "./ranking.js";

const BAR = 300_000;
const any = fc.bigInt({ min: -(2n ** 90n), max: 2n ** 90n });
const pageArb = fc
  .record({ first: fc.integer({ min: 0, max: 9_000_000 }), bars: fc.array(fc.record({ gap: fc.integer({ min: 1, max: 5_000 }), open: any, high: any, low: any, close: any }), { maxLength: 60 }) })
  .map(({ first, bars }) => {
    let step = first;
    return bars.map((b, i): Candle => {
      step += i === 0 ? 0 : b.gap;
      return { time: step * BAR, open: b.open, high: b.high, low: b.low, close: b.close };
    });
  });

describe("candle pages", () => {
  it("MN-ST-2: a page reads back exactly as it was written", () => {
    fc.assert(fc.property(pageArb, (page) => {
        expect(decodeCandles(encodeCandles(page, BAR), page[0]?.time ?? 0, BAR)).toEqual(page);
      }),
    );
  });
  it("refuses bars off the grid, out of order, and damaged text", () => {
    const c = (time: number): Candle => ({ time, open: 1n, high: 1n, low: 1n, close: 1n });
    expect(() => encodeCandles([c(0), c(BAR + 1)], BAR)).toThrow(/grid/);
    expect(() => encodeCandles([c(BAR), c(0)], BAR)).toThrow(/order/);
    for (const bad of ["0,1,2,3", "0,1,2,3,4,5", "0,1,2,3,!", "0,,2,3,4", "0,!1,2,3,4", "0,1!,2,3,4"]) expect(() => decodeCandles(bad, 0, BAR)).toThrow(/damaged/);
  });
});

describe("leaderboard order", () => {
  it("is the t-score on a first try, and only falls with more tries", () => {
    expect(rankScore({ trades: 25, sharpe: 0.4 }, 1)).toBeCloseTo(2);
    // Eight tries cost the root of 2 ln 8.
    expect(rankScore({ trades: 25, sharpe: 0.4 }, 8)).toBeCloseTo(2 - 2.0393);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), fc.double({ min: -50, max: 50, noNaN: true }), fc.integer({ min: 0, max: 1_000_000 }), (trades, sharpe, plays) => {
        const s = rankScore({ trades, sharpe }, plays);
        expect(Number.isFinite(s)).toBe(true);
        expect(rankScore({ trades, sharpe }, plays + 1)).toBeLessThanOrEqual(s);
      }),
    );
  });
});

const legsArb = fc
  .array(fc.record({ share: fc.integer({ min: 1, max: 100 }), moves: fc.array(fc.double({ min: -0.9, max: 0.9, noNaN: true }), { minLength: 1, maxLength: 40 }), offset: fc.integer({ min: 0, max: 9 }) }), { minLength: 1, maxLength: 5 })
  .map((raw): Leg[] => {
    const all = raw.reduce((a, b) => a + b.share, 0);
    return raw.map((r) => {
      let value = 1;
      return { weight: r.share / all, points: r.moves.map((m, i) => ({ at: (i + r.offset) * 7, value: (value *= 1 + m) })) };
    });
  });

describe("floor baskets", () => {
  it("MN-SP-1: ends a step below the floor only after a one-step loss above 1 / multiplier", () => {
    fc.assert(
      fc.property(legsArb, fc.integer({ min: 50, max: 99 }), fc.integer({ min: 1, max: 20 }), (legs, floorPct, m) => {
        const floor = floorPct / 100;
        let before = 1;
        let plain = 1;
        for (const p of basket(legs, floor, m)) {
          const loss = 1 - p.plain / plain;
          expect(p.invested).toBeGreaterThanOrEqual(0);
          expect(p.invested).toBeLessThanOrEqual(1);
          if (before >= floor && p.value < floor - 1e-9) expect(loss).toBeGreaterThan(1 / m - 1e-9);
          if (before <= floor) expect(p.value).toBe(before);
          before = p.value;
          plain = p.plain;
        }
      }),
    );
  });
  it("matches a hand-worked case", () => {
    const [a, b] = basket([{ weight: 1, points: [{ at: 1, value: 0.99 }, { at: 2, value: 1.089 }] }], 0.95, 10);
    expect(a?.invested).toBeCloseTo(0.5);
    expect(a?.value).toBeCloseTo(0.995);
    expect(b?.invested).toBeCloseTo(0.45 / 0.995, 9);
    expect(b?.plain).toBeCloseTo(1.089);
  });
  it("walks parts whose times interleave, and one that falls to nothing", () => {
    const points = (at: number[], values: number[]) => at.map((t, i) => ({ at: t, value: values[i] ?? 0 }));
    // With the floor at 0 it stays fully invested, so each step is just the halves' moves.
    const out = basket([{ weight: 0.5, points: points([2, 4], [1.1, 1.1]) }, { weight: 0.5, points: points([1, 3, 5], [0.9, 0, 0]) }], 0, 10);
    expect(out.map((p) => p.at)).toEqual([1, 2, 3, 4, 5]);
    [0.95, 0.9975, 0.49875, 0.49875, 0.49875].forEach((v, i) => expect(out[i]?.value).toBeCloseTo(v, 9));
  });
  it("measures the fall from the highest point so far", () => {
    expect(deepestFall([1.2, 0.9, 1.5, 1.35])).toBeCloseTo(0.25);
    expect(deepestFall([0.9])).toBeCloseTo(0.1);
    expect(deepestFall([])).toBe(0);
  });
});
