import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dotAt, eased, gridOf, peakOf, ridgesOf, stepTo, type Tried } from "./terrain.js";

const W = 1000;
const H = 500;
const value = fc.double({ min: -100, max: 1_000_000, noNaN: true });
/** Every down with every target, as a map is tested. */
const map = fc
  .record({ rows: fc.integer({ min: 1, max: 12 }), cols: fc.integer({ min: 1, max: 12 }), values: fc.array(value, { minLength: 144, maxLength: 144 }) })
  .map(({ rows, cols, values }): Tried[] => Array.from({ length: rows * cols }, (_, i) => ({ down: 1 + Math.floor(i / cols), along: 1 + (i % cols), value: values[i] ?? 0 })));

describe("the landscape", () => {
  // MN-WEB-6: between two tested values nothing is above the higher or below the lower.
  it("MN-WEB-6: never leaves the range of the two values it joins", () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: -1e9, max: 1e9, noNaN: true }), { maxLength: 20 }), fc.integer({ min: 1, max: 12 }), (values, steps) => {
        const all = eased(values, steps);
        expect(all.length).toBe(values.length === 0 ? 0 : (values.length - 1) * steps + 1);
        for (const [i, v] of values.entries()) expect(all[i * steps]).toBe(v);
        for (const [i, v] of all.entries()) {
          const a = values[Math.floor(i / steps)] ?? 0;
          const b = values[Math.ceil(i / steps)] ?? 0;
          expect(v >= Math.min(a, b) && v <= Math.max(a, b)).toBe(true);
        }
      }),
    );
  });
  it("MN-WEB-6: draws every tested pair once, at its own height on its own ridge", () => {
    fc.assert(
      fc.property(map, (tried) => {
        const g = gridOf(tried);
        const ridges = ridgesOf(g, W, H);
        const dots = ridges.flatMap((r) => r.dots);
        expect(dots).toHaveLength(tried.length);
        expect(new Set(dots.map((d) => d.test)).size).toBe(tried.length);
        for (const r of ridges) {
          expect(r.points.every((p) => p.y <= r.foot + 1e-6 && p.y >= r.top - 1e-6 && p.x >= 0 && p.x <= W)).toBe(true);
          for (const d of r.dots) {
            expect(r.points.some((p) => Math.abs(p.x - d.x) < 1e-6 && Math.abs(p.y - d.y) < 1e-6)).toBe(true);
            const share = (d.test.value - g.low) / (g.high - g.low || 1);
            expect(d.y).toBeCloseTo(r.foot - share * (r.foot - r.top), 4);
          }
        }
      }),
      { numRuns: 60 },
    );
  });
  it("draws from back to front, and leaves untested ground flat", () => {
    const plan = [1, 2, 3].flatMap((down) => [4, 5].map((along) => ({ down, along })));
    const ridges = ridgesOf(gridOf([{ down: 2, along: 4, value: 5 }, { down: 2, along: 5, value: -3 }], plan), W, H);
    expect(ridges.filter((r) => r.tested).map((r) => r.known)).toEqual([false, true, false]);
    expect(ridges.filter((r) => !r.tested && r.known)).toEqual([]);
    expect(ridges.map((r) => r.foot)).toEqual([...ridges.map((r) => r.foot)].sort((a, b) => a - b));
    for (const r of ridges.filter((x) => !x.known)) for (const p of r.points) expect(p.y).toBeCloseTo(r.foot, 6);
  });
  it("finds the best, the pointed-at and the next", () => {
    const tried = [[1, 1, 3], [1, 2, 9], [2, 1, 4], [2, 2, -1]].map(([down = 0, along = 0, v = 0]) => ({ down, along, value: v }));
    const dots = ridgesOf(gridOf(tried), W, H).flatMap((r) => r.dots);
    const best = peakOf(dots);
    expect(best?.test.value).toBe(9);
    expect(peakOf([])).toBeNull();
    if (best === null) return;
    expect(dotAt(dots, best.x + 3, best.y, 10)).toBe(best);
    expect(dotAt(dots, best.x, best.y - 40, 10)).toBeNull();
    expect(stepTo(dots, best, "ArrowDown").test.value).toBe(-1);
    expect(stepTo(dots, best, "ArrowLeft").test.value).toBe(3);
    expect(stepTo(dots, stepTo(dots, best, "ArrowDown"), "ArrowUp")).toBe(best);
    expect(stepTo(dots, best, "ArrowRight")).toBe(best);
    expect(stepTo(dots, best, "a")).toBe(best);
  });
});
