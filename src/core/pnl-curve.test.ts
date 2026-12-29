import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pnlCurve, stepFor, type CurveRecord, type CurveRun } from "./pnl-curve.js";

// Invariant: every point is the sum, over the runs, of the last P&L each had recorded by the end
// of that step, and the last point is what the runs are worth now. The reference below works
// each point out from nothing.

const big = fc.bigInt({ min: -(10n ** 18n), max: 10n ** 18n });
const NOW = 1_800_000_000_000;

function reference(runs: readonly CurveRun[], records: readonly CurveRecord[], step: number, now: number): Map<number, bigint> {
  const known = records.filter((r) => r.at <= now && runs.some((x) => x.id === r.run));
  const out = new Map<number, bigint>();
  for (const bucket of new Set(known.map((r) => Math.floor(r.at / step)))) {
    let sum = 0n;
    for (const run of runs) {
      const mine = known.filter((r) => r.run === run.id && Math.floor(r.at / step) <= bucket).sort((a, b) => a.at - b.at);
      const last = mine.at(-1);
      if (last !== undefined) sum += last.equity - run.starting;
    }
    out.set(bucket, sum);
  }
  return out;
}

describe("pnlCurve", () => {
  it("carries each run forward and ends on the total", () => {
    const runs = [{ id: "a", starting: 100n, equity: 130n }, { id: "b", starting: 50n, equity: 40n }];
    const at = (m: number): number => NOW - m * 60_000;
    expect(pnlCurve(runs, [{ run: "a", at: at(30), equity: 110n }, { run: "b", at: at(20), equity: 45n }, { run: "a", at: at(10), equity: 90n }, { run: "z", at: at(5), equity: 9n }, { run: "a", at: NOW + 1, equity: 9_999n }], 60_000, NOW)).toEqual([
      { at: at(30), pnl: 10n }, { at: at(20), pnl: 5n }, { at: at(10), pnl: -15n }, { at: NOW, pnl: 20n },
    ]);
  });

  it("is empty with no runs, and one point when nothing was recorded", () => {
    expect(pnlCurve([], [{ run: "a", at: 1, equity: 1n }], 60_000, NOW)).toEqual([]);
    expect(pnlCurve([{ id: "a", starting: 5n, equity: 5n }], [], 60_000, NOW + 999)).toEqual([{ at: NOW, pnl: 0n }]);
  });

  it("never draws two points in one second, at a step's edge or at the end", () => {
    const runs = [{ id: "a", starting: 0n, equity: 7n }];
    // Steps of 60,001 ms: one ends inside a second, so two records in that second fall in two steps.
    const edge = 60_001 * 1_500;
    expect(Math.floor((edge - 1) / 1_000)).toBe(Math.floor((edge + 1) / 1_000));
    const early = { run: "a", at: edge - 200_000, equity: 1n };
    expect(pnlCurve(runs, [early, { run: "a", at: edge - 1, equity: 2n }, { run: "a", at: edge + 1, equity: 3n }], 60_001, NOW)).toEqual([
      { at: Math.floor(early.at / 1_000) * 1_000, pnl: 1n }, { at: Math.floor(edge / 1_000) * 1_000, pnl: 3n }, { at: NOW, pnl: 7n },
    ]);
    expect(pnlCurve(runs, [early, { run: "a", at: NOW, equity: 5n }], 60_001, NOW + 999)).toEqual([{ at: Math.floor(early.at / 1_000) * 1_000, pnl: 1n }, { at: NOW, pnl: 7n }]);
  });

  it("steps are a two-hundredth of the span, and never under a minute", () => {
    expect([stepFor(0), stepFor(12_000_000), stepFor(12_000_001), stepFor(200 * 86_400_000)]).toEqual([60_000, 60_000, 60_001, 86_400_000]);
  });

  it("property — agrees with the reference at every step, for any order of records", () => {
    const step = 60_000;
    const arb = fc.record({
      runs: fc.uniqueArray(fc.record({ id: fc.constantFrom("a", "b", "c", "d"), starting: big, equity: big }), { selector: (r) => r.id, minLength: 1, maxLength: 4 }),
      // One record a run and moment: the tables' primary key.
      records: fc.uniqueArray(fc.record({ run: fc.constantFrom("a", "b", "c", "d", "gone"), at: fc.integer({ min: NOW - 40 * step, max: NOW + step }), equity: big }), { selector: (r) => `${r.run} ${String(r.at)}`, maxLength: 40 }),
    });
    fc.assert(
      fc.property(arb, ({ runs, records }) => {
        const got = pnlCurve(runs, records, step, NOW);
        const want = reference(runs, records, step, NOW);
        expect(got.at(-1)).toEqual({ at: NOW, pnl: runs.reduce((n, r) => n + (r.equity - r.starting), 0n) });
        const before = got.slice(0, -1);
        expect(before.length).toBeGreaterThanOrEqual(want.size - 1);
        for (const p of before) expect(p.pnl).toBe(want.get(Math.floor(p.at / step)));
        for (const [i, p] of got.entries()) expect(p.at % 1_000 === 0 && p.at > (got[i - 1]?.at ?? 0)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});
