import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { OptimisePart } from "../api/schemas.js";
import { judge, says, tradesCsv, valuesText, WHY } from "./optimise.js";
import { luckBar } from "./sweep.js";

type Row = OptimisePart["tests"][number];
const row = (n: number, values: number[], pnl: number, t: number | null, noise: Row["noise"] = []): Row => ({ n, values, own: n === 0, net_pnl: pnl.toFixed(2), trades: 30, wins: 10, worst_drawdown_bps: 0, t, thirds: [], noise, curve: [0] });
const part = (tests: Row[], planned = tests.length): OptimisePart => ({ part: 0, parts: 1, tests_planned: planned, left_out: 0, left_out_why: null, axes: [{ name: "a", label: "A", values: [1, 10] }, { name: "b", label: "B", values: [0, 1_000] }], data: { from: 0, to: 1, bars: 1 }, tests });

describe("which versions are only noise", () => {
  it("marks a winner whose neighbours lost, and ranks a steady one above it", () => {
    // A lone peak at 1 among losers; a plateau from 7 to 10.
    const j = judge([part([row(0, [1, 0], 900, 9), row(1, [2, 0], -5, -1), row(2, [3, 0], -5, -1), row(3, [4, 0], -5, -1), row(4, [5, 0], -5, -1), row(5, [7, 0], 50, 4), row(6, [8, 0], 50, 4.5), row(7, [9, 0], 50, 5), row(8, [10, 0], 50, 4)])]);
    expect(j.versions.find((v) => v.n === 0)).toMatchObject({ noise: ["alone"], steady: -1 });
    // The plateau is as steady all along, so the earliest of it comes first.
    expect(j.versions.slice(0, 4).map((v) => [v.n, v.steady])).toEqual([[5, 4], [6, 4], [7, 4], [8, 4]]);
    expect(j.versions.at(-1)?.n).toBe(0);
    expect(j).toMatchObject({ quiet: 8, beats: 4 });
    expect(says(j)).toBe("4 of 9 beat luck.");
    expect(WHY.alone).toBe("Its neighbours lost");
  });
  it("counts each variable the same, however wide its range", () => {
    // Next to [1, 0] along A is one step of nine; along B, a third of the range is further though the file calls it 300.
    const j = judge([part([row(0, [1, 0], 10, 1), ...[2, 3, 4].map((a, i) => row(i + 1, [a, 0], 10, 1)), row(4, [1, 300], 10, 1), row(5, [10, 1_000], -10, -9), row(6, [9, 1_000], -10, -9)])]);
    expect(j.versions.find((v) => v.n === 0)).toMatchObject({ noise: [], steady: 1 });
  });
  it("says so when nothing is left", () => {
    expect(says(judge([]))).toBe("");
    expect(says(judge([part([row(0, [1, 0], 10, 3, ["one_trade"])])]))).toBe("All 1 are noise.");
    expect(says(judge([part([row(0, [1, 0], 10, 1), row(1, [2, 0], 10, null)])]))).toBe("None of 2 beats luck.");
    expect(says(judge([part([row(0, [1, 0], 10, 5), row(1, [2, 0], 10, 3), row(2, [3, 0], -1, -4)], 3)]))).toBe("2 of 3 beat luck.");
    expect(valuesText([{ label: "Fast" }, { label: "Stop" }], [5, 2.5000000001])).toBe("Fast: 5 · Stop: 2.5");
  });
  // Invariant: nothing is lost or counted twice, noise is never above a quiet one, none is ranked above its own evidence,
  // and luck is judged by the number planned, however few are in.
  it("MN-OP-2: never flatters a version", () => {
    const one = fc.record({ a: fc.integer({ min: 1, max: 10 }), b: fc.integer({ min: 0, max: 1_000 }), pnl: fc.integer({ min: -(10 ** 9), max: 10 ** 9 }), t: fc.option(fc.double({ min: -50, max: 50, noNaN: true })), noise: fc.subarray(["few_trades", "one_trade", "one_stretch"] as const) });
    fc.assert(
      fc.property(fc.array(one, { minLength: 1, maxLength: 40 }), fc.integer({ min: 40, max: 144 }), (raw, planned) => {
        const rows = raw.map((r, n) => row(n, [r.a, r.b], r.pnl, r.t, r.noise));
        const j = judge([part(rows.slice(0, 9), planned), part(rows.slice(9), planned)]);
        expect(j.versions.map((v) => v.n).sort((x, y) => x - y)).toEqual(rows.map((r) => r.n));
        expect(j.bar).toBe(luckBar(planned));
        const noisy = j.versions.map((v) => v.noise.length > 0);
        expect(noisy).toEqual([...noisy].sort((x, y) => Number(x) - Number(y)));
        for (const v of j.versions) {
          const was = rows[v.n];
          expect(v.noise.slice(0, was?.noise.length)).toEqual(was?.noise);
          if (v.t === null) expect(v.steady).toBeNull();
          else expect(v.steady).toBeLessThanOrEqual(v.t);
        }
        expect(j.quiet).toBe(noisy.filter((x) => !x).length);
        expect(j.beats).toBeLessThanOrEqual(j.quiet);
      }),
    );
  });
  it("writes trades out with every cent", () => {
    expect(tradesCsv([{ symbol: "SOL", side: "long", opened_at: 0, closed_at: 3_600_000, entry: "1.00", exit: "2.00", size: "3.00", pnl: "2.990001", reason: "take_profit" }])).toBe("opened,closed,market,side,entry,exit,size,pnl_after_fees,closed_by\n1970-01-01T00:00:00.000Z,1970-01-01T01:00:00.000Z,SOL,long,1.00,2.00,3.00,2.990001,take_profit\n");
  });
});
