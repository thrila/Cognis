import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Sweep } from "../api/schemas.js";
import { aroundOf, sameBars, saysAround } from "./neighbours.js";

const part = (pnls: readonly number[], t: number | null = 0): Sweep => ({
  name: "x",
  program: { id: "squire", name: "Squire" },
  tests_run: pnls.length,
  luck_bar: 0,
  beats_luck: false,
  note: "",
  markets: [],
  skipped: [],
  axes: [{ name: "a", label: "A" }, { name: "b", label: "B" }],
  map: { xs: [1, 2], ys: [3, 4], parts: 2 },
  tests: pnls.map((p, i) => ({ symbol: "SOL", timeframe: "1h", x: 1 + (i % 2), y: 3 + Math.floor(i / 2), own: i === 0, verdict: "not_yet", net_pnl: p.toFixed(2), trades: 20, wins: 5, worst_drawdown_bps: 0, t, curve: [0] })),
});

describe("the versions around a strategy", () => {
  // Invariant: every test is counted once, a loss is never counted as money made, and the bar is luck over all of them.
  it("counts what made money over every part", () => {
    fc.assert(
      fc.property(fc.array(fc.array(fc.integer({ min: -5_000, max: 1_000_000 }), { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 4 }), (all) => {
        const a = aroundOf(all.map((p) => part(p)), 5_000);
        expect(a.places).toHaveLength(all.flat().length);
        expect(a.won).toBe(all.flat().filter((v) => v > 0).length);
        expect(a.beats).toBe(0);
        for (const p of a.places) expect(p.value).toBeCloseTo(Number(p.test.net_pnl) / 50, 9);
      }),
    );
  });
  it("notices when a part was tested on other bars", () => {
    const on = (from: number, to: number): Sweep => ({ ...part([1]), markets: [{ symbol: "SOL", timeframe: "1h", from, to, bars: 9, missing: 0 }] });
    expect(sameBars([], 1, 2)).toBe(true);
    expect(sameBars([on(1, 2), on(1, 2)], 1, 2)).toBe(true);
    expect(sameBars([on(1, 2), on(1, 3)], 1, 2)).toBe(false);
    expect(sameBars([on(0, 2), on(1, 2)], 1, 2)).toBe(false);
  });
  it("lays one variable along a single ridge", () => {
    const one: Sweep = { ...part([1, 2]), map: { xs: [7, 8, 9], ys: [], parts: 2 }, tests: part([1, 2]).tests.map((t, i) => ({ ...t, x: 7 + i, y: null })) };
    const a = aroundOf([one], 5_000);
    expect(a.plan).toEqual([{ down: 0, along: 7 }, { down: 0, along: 8 }, { down: 0, along: 9 }]);
    expect(a.places.map((p) => [p.down, p.along])).toEqual([[0, 7], [0, 8]]);
    expect(a.places[0]?.test.axes[0]?.label).toBe("A");
  });
  it("says it plainly", () => {
    expect(saysAround(aroundOf([], 5_000))).toBe("");
    expect(saysAround(aroundOf([part([5, -5, 0])], 5_000))).toBe("1 of 3 versions around it made money. None beats luck: try this many and one always looks good.");
    expect(saysAround(aroundOf([part([-5])], 5_000))).toContain("None of the 1 versions");
    // Four tests: luck alone reaches the root of 2 ln 4, 1.67.
    expect(saysAround(aroundOf([part([5, 5], 1.6), part([5, 5], 1.7)], 5_000))).toBe("All 4 versions around it made money. 2 beat what luck would reach.");
    expect(aroundOf([part([1])], 5_000)).toMatchObject({ total: 4, plan: [{ down: 1, along: 3 }, { down: 1, along: 4 }, { down: 2, along: 3 }, { down: 2, along: 4 }] });
    expect(aroundOf([part([1])], 0).places[0]?.value).toBe(0);
  });
});
