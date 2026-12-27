import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { along, both, LENGTH, out, SCENES, SHARED, showing } from "./time.js";

describe("the film's clock", () => {
  // Invariant: at every second one or two scenes are showing, in order and touching.
  it("never leaves the screen empty", () => {
    expect(SCENES[0]?.from).toBe(0);
    expect(SCENES.at(-1)?.to).toBe(LENGTH);
    for (const [i, s] of SCENES.entries()) {
      expect(s.to - s.from).toBeGreaterThan(2 * SHARED);
      if (i > 0) expect(s.from).toBe(SCENES[i - 1]?.to);
    }
    fc.assert(
      fc.property(fc.double({ min: 0, max: LENGTH, noNaN: true }), (t) => {
        const on = showing(t);
        expect(on.length).toBeGreaterThan(0);
        expect(on.length).toBeLessThanOrEqual(2);
        expect(on.some((s) => t >= s.from && t <= s.to)).toBe(true);
      }),
    );
  });
  // Invariant: a movement starts at 0, ends at 1, stays between and never turns back.
  it("moves one way", () => {
    const time = fc.double({ min: -100, max: 100, noNaN: true });
    fc.assert(
      fc.property(time, time, time, time, (a, b, x, y) => {
        const [from, to] = a <= b ? [a, b] : [b, a];
        const [first, then] = x <= y ? [x, y] : [y, x];
        for (const f of [along, out, both]) {
          expect(f(from - 1, from, to)).toBe(0);
          expect(f(to + 1, from, to)).toBe(1);
          expect(f(first, from, to)).toBeLessThanOrEqual(f(then, from, to) + 1e-9);
          expect(f(first, from, to)).toBeGreaterThanOrEqual(0);
          expect(f(first, from, to)).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
  it("eases out as it eased in, with no jump in the middle", () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (x) => Math.abs(both(x, 0, 1) + both(1 - x, 0, 1) - 1) < 1e-9));
  });
});
