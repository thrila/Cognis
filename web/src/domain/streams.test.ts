import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { apart, bands, GATE, parted, PRESSED, stops, streamAt } from "./streams.js";

const unit = fc.double({ min: 0, max: 1, noNaN: true });
const line = fc.double({ min: -1, max: 1, noNaN: true });
const time = fc.double({ min: 0, max: 1e6, noNaN: true });

describe("the ground's lines", () => {
  // They keep their order everywhere and always, so none ever crosses another.
  it("never cross", () => {
    fc.assert(
      fc.property(line, line, unit, time, (a, b, x, t) => {
        fc.pre(b - a > 1e-6);
        expect(streamAt(b, x, t)).toBeGreaterThan(streamAt(a, x, t));
      }),
      { numRuns: 1_000 },
    );
  });
  it("start apart, are pressed together, and stay so past the gate", () => {
    expect(apart(0)).toBe(1);
    expect(apart(GATE / 2)).toBeCloseTo((1 + PRESSED) / 2, 10);
    expect(apart(GATE)).toBeCloseTo(PRESSED, 10);
    expect(apart(1)).toBeCloseTo(PRESSED, 10);
    fc.assert(fc.property(unit, unit, (a, b) => apart(Math.min(a, b)) >= apart(Math.max(a, b))));
  });
  it("sways, but only a little", () => {
    expect(streamAt(0, 0, 0)).toBe(0);
    expect(streamAt(0.5, 0, 0)).toBeCloseTo(0.5 + 0.1 * Math.sin(1.2), 10);
    expect(streamAt(0.5, 0.4, 2)).toBeCloseTo(((1 + PRESSED) / 2) * (0.5 + 0.1 * Math.sin(1.2 + 2 - 0.7) * 0.8), 10);
    expect(streamAt(0.5, 0, 4)).not.toBeCloseTo(streamAt(0.5, 0, 0), 3);
    fc.assert(fc.property(line, unit, time, (u, x, t) => Math.abs(streamAt(u, x, t) - u * apart(x)) <= 0.1 * apart(x) + 1e-12));
  });
  // Moved away from the pointer and never towards it, in the same order as before.
  it("open around the pointer without crossing", () => {
    const gap = fc.double({ min: -2_000, max: 2_000, noNaN: true });
    fc.assert(
      fc.property(gap, gap, unit, fc.integer({ min: 20, max: 400 }), (a, b, near, reach) => {
        expect(Math.abs(parted(a, near, reach))).toBeGreaterThanOrEqual(Math.abs(a));
        fc.pre(b - a > 1e-6);
        expect(parted(b, near, reach)).toBeGreaterThan(parted(a, near, reach));
      }),
      { numRuns: 1_000 },
    );
    expect(parted(10, 1, 100)).toBeCloseTo(10 + 30 * Math.exp(-0.01), 10);
    expect(parted(-10, 0, 100)).toBe(-10);
  });
  // Found by looking: a page that was not on screen had no width, and drawing it never ended.
  it("ends, whatever the size of the page", () => {
    expect(stops(26, 0, 26)).toHaveLength(27);
    expect(stops(0, 0, 26)).toEqual([]);
    expect(stops(10, 192, 26)).toEqual([0, 4, 8, 10]);
    fc.assert(
      // Nothing, or at least a millionth of a pixel: below that a division rounds to nothing.
      fc.property(fc.oneof(fc.constant(0), fc.double({ min: 1e-6, max: 8_000, noNaN: true })), fc.integer({ min: 0, max: 8_000 }), (end, wide) => {
        const all = stops(end, wide, 26);
        expect([all[0], all.at(-1)]).toEqual(end === 0 ? [undefined, undefined] : [0, end]);
        all.slice(1).forEach((x, i) => {
          expect(x - (all[i] ?? 0)).toBeGreaterThanOrEqual(0);
          expect(x - (all[i] ?? 0)).toBeLessThanOrEqual(26 + 1e-9);
        });
      }),
    );
  });

  // Invariant: bands stay in order, inside the ground, and never touch, at any count and width.
  it("lays its bands side by side with a gap between", () => {
    expect(bands(2, 0.5)).toEqual([
      [-0.75, -0.25],
      [0.25, 0.75],
    ]);
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), fc.double({ min: 0.01, max: 0.99, noNaN: true }), (n, full) => {
        const edges = bands(n, full).flat();
        expect(edges).toHaveLength(n * 2);
        expect(edges[0]).toBeGreaterThan(-1);
        expect(edges.at(-1)).toBeLessThan(1);
        edges.slice(1).forEach((e, i) => expect(e).toBeGreaterThan(edges[i] ?? Infinity));
      }),
    );
  });
});
