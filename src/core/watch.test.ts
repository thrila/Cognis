import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { P1, P2, tapeArb } from "../../test/fixtures.js";
import { CHANGE_METRICS, holds, METRICS } from "./strategy.js";
import { liquidityUsd, metricView } from "./tape.js";
import { compileWatch, coolingDown, watchHits, WatchInput } from "./watch.js";
import { compareFractions } from "../model/decimal.js";

const conditionArb = fc
  .record({
    metric: fc.constantFrom(...METRICS),
    op: fc.constantFrom(">", "<", ">=", "<="),
    value: fc.integer({ min: -200, max: 200 }),
    ticks: fc.integer({ min: 1, max: 10 }),
  })
  .map(({ metric, op, value, ticks }) =>
    CHANGE_METRICS.has(metric)
      ? { metric, op, value, ticks }
      : { metric, op, value },
  );

const watchArb = fc.record({
  mode: fc.constantFrom("all", "any"),
  conditions: fc.array(conditionArb, { minLength: 1, maxLength: 3 }),
  maxPools: fc.integer({ min: 1, max: 2 }),
  pools: fc.option(fc.subarray([P1, P2], { minLength: 1 }), { nil: undefined }),
});

type W = typeof watchArb extends fc.Arbitrary<infer T> ? T : never;
const compile = (w: W) => {
  const input = WatchInput.parse({
    name: "w",
    universe: {
      min_liquidity_usd: 0,
      max_pools: w.maxPools,
      ...(w.pools === undefined ? {} : { pools: w.pools }),
    },
    conditions:
      w.mode === "all" ? { all: w.conditions } : { any: w.conditions },
  });
  const c = compileWatch(input);
  if (!c.ok) throw new Error(JSON.stringify(c.issues));
  return c.rule;
};

describe("watches", () => {
  it("hit exactly the pools in the universe whose conditions hold", () => {
    fc.assert(
      fc.property(tapeArb, watchArb, fc.nat(), (frames, w, at) => {
        const rule = compile(w);
        const index = at % frames.length;
        const frame = frames[index];
        if (frame === undefined) return;
        // Independent oracle: filter, rank by liquidity, cap, then test every condition.
        const universe = frame.bars
          .filter((b) => w.pools === undefined || w.pools.includes(b.pool))
          .sort((a, b) => compareFractions(liquidityUsd(b), liquidityUsd(a)))
          .slice(0, w.maxPools);
        const expected = universe
          .filter((b) => {
            const view = metricView(frames, index, b.pool);
            const results = rule.entry.conditions.map((c) => holds(c, view));
            return w.mode === "all"
              ? results.every(Boolean)
              : results.some(Boolean);
          })
          .map((b) => b.pool);
        expect(watchHits(rule, frames, index)).toEqual(expected);
      }),
      { numRuns: 300 },
    );
  });

  it("never see a later frame", () => {
    fc.assert(
      fc.property(tapeArb, watchArb, fc.nat(), (frames, w, at) => {
        const rule = compile(w);
        const index = at % frames.length;
        expect(watchHits(rule, frames, index)).toEqual(
          watchHits(rule, frames.slice(0, index + 1), index),
        );
      }),
      { numRuns: 300 },
    );
  });

  it("stay quiet for cooldown_ticks after firing", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 1, max: 200 }),
        (cooldown, ticks) => {
          // Fires whenever allowed: the gap between firings is exactly cooldown + 1.
          let last: number | null = null;
          const fired: number[] = [];
          for (let t = 0; t < ticks; t += 1) {
            if (coolingDown(last, cooldown, t)) continue;
            fired.push(t);
            last = t;
          }
          fired
            .slice(1)
            .forEach((t, i) => expect(t - (fired[i] ?? 0)).toBe(cooldown + 1));
          expect(fired[0]).toBe(0);
        },
      ),
    );
  });

  it("report condition errors under conditions, not entry", () => {
    const bad = compileWatch({
      name: "w",
      universe: { min_liquidity_usd: 0, max_pools: 1 },
      conditions: {
        all: [{ metric: "liquidity_usd", op: ">", value: 1, ticks: 5 }],
      },
    });
    expect(bad.ok ? [] : bad.issues.map((i) => i.path)).toEqual([
      "conditions.all[0].ticks",
    ]);
    expect(bad.ok ? "" : bad.issues[0]?.message).toMatch(
      /^conditions\.all\[0\]\.ticks:/,
    );
    expect(
      WatchInput.safeParse({
        name: "w",
        universe: { max_pools: 1 },
        conditions: { all: [] },
      }).success,
    ).toBe(false);
    expect(
      WatchInput.safeParse({
        name: "w",
        universe: { max_pools: 1 },
        conditions: { all: [{ metric: "liquidity_usd", op: ">", value: 1 }] },
        run: "x",
      }).success,
    ).toBe(false);
  });
});
