import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { asciiRow, RAMP } from "./ascii.js";

const asciiFrame = (cols: number, rows: number, t: number) => {
  const all = Array.from({ length: rows }, (_, y) => asciiRow(cols, y, t));
  return { dim: all.map((r) => r.dim), lit: all.map((r) => r.lit) };
};

describe("the ground in characters", () => {
  // Whatever the window and the moment: every row is whole, uses only the ramp, and no place is
  // written twice (two characters on one place would smear).
  it("fills its size exactly and writes each place once", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 260 }), fc.integer({ min: 0, max: 90 }), fc.double({ min: 0, max: 1e7, noNaN: true }), (cols, rows, t) => {
        const f = asciiFrame(cols, rows, t);
        f.dim.forEach((d, y) => {
          const l = f.lit[y] ?? "";
          expect([d.length, l.length]).toEqual([cols, cols]);
          for (let x = 0; x < cols; x += 1) {
            if (!RAMP.includes(d.charAt(x)) || !RAMP.includes(l.charAt(x))) throw new Error(`not in the ramp at ${String(x)},${String(y)}`);
            if (d.charAt(x) !== " " && l.charAt(x) !== " ") throw new Error(`written twice at ${String(x)},${String(y)}`);
          }
        });
      }),
      { numRuns: 60 },
    );
  });
  it("moves, leaves room to breathe, and lights only the crests", () => {
    const [a, b] = [asciiFrame(160, 50, 0), asciiFrame(160, 50, 1)];
    expect(asciiFrame(160, 50, 0)).toEqual(a);
    expect(a).not.toEqual(b);
    const ink = (rows: readonly string[]): number => rows.join("").replaceAll(" ", "").length / 8_000;
    for (let t = 0; t < 600; t += 20) {
      const f = asciiFrame(160, 50, t);
      const [dim, lit] = [ink(f.dim), ink(f.lit)];
      expect(dim + lit).toBeGreaterThan(0.25);
      expect(dim + lit).toBeLessThan(0.85);
      expect(lit).toBeLessThan(dim);
    }
  });
});
