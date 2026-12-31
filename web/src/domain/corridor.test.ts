import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nearest, pathOf, placeLabels, scaleFor, timesUnder } from "./corridor.js";

describe("the times under a drawing", () => {
  const HOUR = 3_600_000;
  const DAWN = Date.UTC(2026, 11, 30, 9);
  it("names a day once, then its times", () => {
    expect(timesUnder(DAWN, DAWN + 36 * HOUR, 5, "UTC")).toEqual(["30 Dec", "18:00", "31 Dec", "12:00", "21:00"]);
    expect(timesUnder(DAWN, DAWN + 96 * HOUR, 5, "UTC")).toEqual(["30 Dec", "31 Dec", "1 Jan", "2 Jan", "3 Jan"]);
  });
  // The same day is never written twice, whatever the span (under a year, so no date comes round again).
  it("never repeats a day", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4e12 }), fc.integer({ min: 0, max: 8_000 * HOUR }), (from, span) => {
        const days = timesUnder(from, from + span, 5, "UTC").filter((t) => !t.includes(":"));
        expect(new Set(days).size).toBe(days.length);
      }),
    );
  });
});

describe("corridor geometry", () => {
  it("maps the target to the top and the floor to the bottom, and holds what is outside", () => {
    const s = scaleFor(0, 10, 4_700, 5_500);
    expect([s.y(5_500), s.y(4_700), s.y(5_100), s.y(9_000), s.y(0)]).toEqual([0, 100, 50, 0, 100]);
    expect([s.x(0), s.x(5), s.x(10)]).toEqual([0, 50, 100]);
    expect(scaleFor(5, 5, 1, 1).x(5)).toBe(0);
  });

  it("draws lines, and floors as steps", () => {
    const p = [{ x: 0, y: 10 }, { x: 50, y: 20.005 }, { x: 100, y: 30 }];
    expect(pathOf(p)).toBe("M0 10L50 20.01L100 30");
    expect(pathOf(p, true)).toBe("M0 10H50V20.01H100V30");
    expect(pathOf([])).toBe("");
  });

  // Whatever the lines, labels never overlap, never leave the drawing, and keep their order.
  it("places labels without overlap", () => {
    fc.assert(
      fc.property(fc.array(fc.float({ min: 0, max: 100, noNaN: true }), { minLength: 1, maxLength: 6 }), fc.integer({ min: 120, max: 600 }), (ys, height) => {
        const lines = ys.map((y, i) => ({ key: String(i), y }));
        const at = placeLabels(lines, height, 20);
        const placed = [...lines].sort((a, b) => a.y - b.y).map((l) => at.get(l.key) ?? Number.NaN);
        for (const [i, y] of placed.entries()) {
          expect(y).toBeGreaterThanOrEqual(10 - 1e-6);
          expect(y).toBeLessThanOrEqual(height - 10 + 1e-6);
          if (i > 0) expect(y - (placed[i - 1] ?? 0)).toBeGreaterThanOrEqual(20 - 1e-6);
        }
      }),
    );
  });

  it("finds the point under the pointer", () => {
    const pts = [0, 10, 20].map((at) => ({ at, equity: 1 }));
    expect([nearest(pts, 0, 20, 0), nearest(pts, 0, 20, 0.45), nearest(pts, 0, 20, 1)]).toEqual([0, 1, 2]);
  });
});
