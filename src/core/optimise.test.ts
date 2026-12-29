import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BacktestTrade } from "./backtest.js";
import { axisWithin, judge, MIN_TESTS, MOST_AXES, MOST_TESTS, PART_TESTS, planOf } from "./optimise.js";
import type { Param } from "./script/script.js";
import type { Axis } from "./sweep.js";

const param = (value: number, min: number, max: number, step: number): Param => ({ name: "n", label: "N", value, initial: value, range: { min, max, step } });
const trade = (openedAt: number, pnl: bigint): BacktestTrade => ({ symbol: "SOL", side: "long", openedAt, closedAt: openedAt + 1, entry: 100_000_000n, exit: 100_000_000n, size: 1_000_000_000n, pnl, stopBps: 100, reason: "take_profit", because: [] });

describe("what an optimisation tries", () => {
  it("keeps to the bounds asked for, on the file's own steps", () => {
    expect(axisWithin(param(20, 10, 50, 5), 18, 41)).toMatchObject({ values: [20, 25, 30, 35, 40], own: 0 });
    expect(axisWithin(param(20, 10, 50, 5), undefined, undefined)?.values).toEqual([10, 15, 20, 25, 30, 35, 40, 45, 50]);
    // The file's own value is outside: it is not among these, and none of them is called its own.
    expect(axisWithin(param(20, 10, 50, 5), 30, 40)).toMatchObject({ values: [30, 35, 40], own: -1 });
    expect(axisWithin(param(20, 10, 50, 5), 10, 20)).toMatchObject({ values: [10, 15, 20], own: 2 });
    expect(axisWithin(param(20, 10, 50, 5), 30, 30)).toMatchObject({ values: [30], own: -1 });
    expect(axisWithin(param(20, 10, 50, 5), 31, 34)).toBeNull();
    expect(axisWithin(param(20, 10, 50, 5), 40, 30)).toBeNull();
    expect(axisWithin(param(0.3, 0.1, 0.7, 0.1), 0.2, 0.6)?.values).toEqual([0.2, 0.3, 0.4, 0.5, 0.6]);
    expect(axisWithin({ ...param(1, 0, 2, 1), value: true, range: null }, undefined, undefined)).toBeNull();
    expect(axisWithin({ ...param(1, 0, 2, 1), value: true }, undefined, undefined)).toBeNull();
  });
  // Invariant: every value is inside the file's bounds and the user's, and on one of the file's steps, or its own value.
  it("MN-OP-3: tries only values the file allows", () => {
    const bound = fc.option(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { nil: undefined });
    fc.assert(
      fc.property(fc.integer({ min: -1_000, max: 1_000 }), fc.integer({ min: 1, max: 500 }), fc.constantFrom(0.01, 0.1, 0.25, 1, 5), fc.nat(), bound, bound, (lowSteps, count, step, pick, min, max) => {
        const low = Number((lowSteps * step).toPrecision(12));
        const high = Number(((lowSteps + count) * step).toPrecision(12));
        const value = Number(((lowSteps + (pick % (count + 1))) * step).toPrecision(12));
        const axis = axisWithin(param(value, low, high, step), min, max);
        if (axis === null) return;
        expect(axis.values.length).toBeLessThanOrEqual(12);
        expect(new Set(axis.values).size).toBe(axis.values.length);
        for (const v of axis.values) {
          expect(v >= low - 1e-9 && v <= high + 1e-9).toBe(true);
          expect(v >= (min ?? -Infinity) - step * 1e-6 && v <= (max ?? Infinity) + step * 1e-6).toBe(true);
          expect(Math.abs((v - low) / step - Math.round((v - low) / step))).toBeLessThan(1e-6);
        }
        if (axis.own >= 0) expect(axis.values[axis.own]).toBe(value);
      }),
      { numRuns: 500 },
    );
  });

  const axesOf = (sizes: readonly number[]): Axis[] => sizes.map((n, k) => ({ name: `v${String(k)}`, label: "", own: 0, values: Array.from({ length: n }, (_, i) => i + k * 100) }));
  // Invariant: the first is the file's own, none is tried twice, all are made of the axes' values, there are as many as
  // asked for or as exist, and cutting the plan into parts loses and repeats nothing.
  it("MN-OP-1: is the same plan every time, and its parts are all of it once", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: MOST_AXES }), fc.integer({ min: MIN_TESTS, max: MOST_TESTS }), fc.boolean(), (sizes, tests, outside) => {
        const axes = axesOf(sizes);
        const own = axes.map((a) => (outside ? -1 : (a.values.at(-1) ?? 0)));
        const plan = planOf(axes, own, tests);
        const all = sizes.reduce((n, s) => n * s, 1) + (outside ? 1 : 0);
        expect(plan[0]).toEqual(own);
        expect(plan.length).toBe(Math.min(tests, all));
        expect(new Set(plan.map(String)).size).toBe(plan.length);
        for (const v of plan.slice(1)) v.forEach((x, k) => expect(axes[k]?.values).toContain(x));
        const parts = Array.from({ length: Math.ceil(plan.length / PART_TESTS) }, (_, p) => plan.slice(p * PART_TESTS, (p + 1) * PART_TESTS));
        expect(parts.flat()).toEqual(plan);
        expect(planOf(axes, own, tests)).toEqual(plan);
      }),
      { numRuns: 300 },
    );
  });
  it("spreads the tests when they cannot all be tried", () => {
    const plan = planOf(axesOf([12, 12, 12, 12]), [0, 100, 200, 300], 72);
    // Every value of every variable is tried, and none hogs the plan.
    for (const k of [0, 1, 2, 3]) {
      const counts = Array.from({ length: 12 }, (_, i) => plan.filter((v) => v[k] === i + k * 100).length);
      expect(Math.min(...counts)).toBeGreaterThanOrEqual(3);
      expect(Math.max(...counts)).toBeLessThanOrEqual(10);
    }
  });
});

describe("what is noise", () => {
  const spread = (pnl: readonly bigint[]): BacktestTrade[] => pnl.map((p, i) => trade(i * 10, p));
  it("names why a result says little", () => {
    const steady = spread([5n, 5n, 5n, -1n, 5n, 5n].map((v) => v * 1_000_000n));
    expect(judge(steady, 0, 60, 6)).toMatchObject({ noise: [] });
    expect(judge(steady, 0, 60, 7).noise).toEqual(["few_trades"]);
    const lucky = spread([-1n, 9n, -1n, -1n, -1n, -1n].map((v) => v * 1_000_000n));
    expect(judge(lucky, 0, 60, 6).noise).toEqual(["one_trade", "one_stretch"]);
    // A loss is already a no: only its few trades are worth a word.
    expect(judge(spread([-5n, 1n].map((v) => v * 1_000_000n)), 0, 20, 6).noise).toEqual(["few_trades"]);
    expect(judge([], 0, 60, 6)).toEqual({ thirds: [null, null, null], noise: ["few_trades"] });
  });
  it("cuts the period in three by when a trade opened", () => {
    const t = [trade(0, 1_000_000n), trade(19, 1_000_000n), trade(20, -1_000_000n), trade(59, 1_000_000n), trade(60, 1_000_000n)];
    const { thirds } = judge(t, 0, 60, 1);
    expect(thirds.map((v) => (v ?? 0) > 0)).toEqual([true, false, true]);
    // The same trades a year later, in the same period a year later.
    const late = 31_536_000_000;
    expect(judge(t.map((x) => ({ ...x, openedAt: x.openedAt + late })), late, late + 60, 1).thirds).toEqual(thirds);
    expect(judge([trade(25, 1_000_000n)], 0, 60, 1).thirds.map((v) => v === null)).toEqual([true, false, true]);
  });
  // Invariant: a profit called quiet has enough trades, survives losing its best one, and was made in two of the three thirds at least.
  it("never calls a fluke quiet", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 299 }), fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n })), { maxLength: 40 }), fc.integer({ min: 1, max: 40 }), (raw, least) => {
        const trades = raw.map(([at, pnl]) => trade(at, pnl));
        const { noise, thirds } = judge(trades, 0, 300, least);
        const net = trades.reduce((n, t) => n + t.pnl, 0n);
        const best = trades.reduce((m, t) => (t.pnl > m ? t.pnl : m), 0n);
        expect(noise.includes("few_trades")).toBe(trades.length < least);
        expect(noise.includes("one_trade")).toBe(net > 0n && net <= best);
        expect(noise.includes("one_stretch")).toBe(net > 0n && thirds.filter((v) => (v ?? 0) > 0).length < 2);
      }),
    );
  });
});
