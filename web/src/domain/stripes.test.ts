import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bendsOf, clearOf, stripePath, type Sweep } from "./stripes.js";

const sweep: fc.Arbitrary<Sweep> = fc
  .record({ right: fc.integer({ min: 0, max: 2_000 }), radius: fc.integer({ min: 20, max: 600 }), slope: fc.integer({ min: 10, max: 80 }), turn: fc.integer({ min: 0, max: 4_000 }), more: fc.integer({ min: 0, max: 2_000 }) })
  // The rise is never less than the two bends need.
  .map(({ more, ...s }) => ({ ...s, left: s.right + 2 * s.radius * (1 - Math.cos((s.slope * Math.PI) / 180)) + more }));
const part = fc.double({ min: -0.9, max: 0.9, noNaN: true });

describe("the front page's stripes", () => {
  // The gap between two stripes is the same at both ends of both bends, and they end at the height asked for.
  it("stay the same distance apart all the way", () => {
    fc.assert(
      fc.property(sweep, part, part, (s, a, b) => {
        const [one, two] = [bendsOf(s, a * s.radius), bendsOf(s, b * s.radius)];
        const gap = Math.abs(a - b) * s.radius;
        one.forEach((p, i) => {
          const q = two[i] ?? { x: Number.NaN, y: Number.NaN };
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(gap, 5);
        });
        expect(one[0].y).toBeCloseTo(s.left + a * s.radius, 5);
        expect(one[3].y).toBeCloseTo(s.right + a * s.radius, 5);
      }),
    );
  });
  // Between the bends every stripe runs at the slope, always up and to the right.
  it("climb at the slope asked for", () => {
    fc.assert(
      fc.property(sweep, part, (s, a) => {
        const [, up, top] = bendsOf(s, a * s.radius);
        fc.pre(top.x - up.x > 1);
        expect((Math.atan2(up.y - top.y, top.x - up.x) * 180) / Math.PI).toBeCloseTo(s.slope, 3);
      }),
    );
  });
  // Moved clear of the words, the stripe's slope runs through the point asked for, and nothing else changes.
  it("pass the headline where asked", () => {
    fc.assert(
      fc.property(sweep, part, fc.integer({ min: 0, max: 4_000 }), fc.integer({ min: 0, max: 2_000 }), (s, a, x, y) => {
        const moved = clearOf(s, a * s.radius, { x, y });
        const [, up] = bendsOf(moved, a * s.radius);
        expect((up.y - y) * Math.cos((s.slope * Math.PI) / 180)).toBeCloseTo((x - up.x) * Math.sin((s.slope * Math.PI) / 180), 4);
        expect({ ...moved, turn: s.turn }).toEqual(s);
      }),
    );
  });
  it("draws one worked example", () => {
    expect(stripePath({ left: 300, right: 100, turn: 50, radius: 100, slope: 90 }, 10, 0, 400)).toBe("M0.0 310.0H50.0A110.0 110.0 0 0 0 160.0 200.0L160.0 200.0A90.0 90.0 0 0 1 250.0 110.0H400.0");
  });
});
