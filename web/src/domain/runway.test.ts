import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { reward, runwayOf } from "./runway.js";

const money = fc.double({ min: 0, max: 1e9, noNaN: true });

describe("the runway", () => {
  // Every mark is on the drawing, and marks keep the order of the money they stand for.
  it("keeps the order of end, stop, start, equity and target, always inside the drawing", () => {
    fc.assert(
      fc.property(fc.array(money, { minLength: 4, maxLength: 4 }), money, (four, equity) => {
        const [end = 0, stop = 0, start = 0, target = 0] = [...four].sort((a, b) => a - b);
        const r = runwayOf({ end, stop, start, target, equity });
        for (const v of [r.stop, r.start, r.equity]) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(100);
        }
        expect(r.stop).toBeLessThanOrEqual(r.start);
        if (equity > start) expect(r.equity).toBeGreaterThanOrEqual(r.start);
        if (equity < stop) expect(r.equity).toBeLessThanOrEqual(r.stop);
        expect(r.over === "ended").toBe(equity <= end);
      }),
    );
  });

  it("places a Squire account where a hand would", () => {
    expect(runwayOf({ end: 4_700, stop: 4_775, start: 5_000, target: 5_500, equity: 5_100 })).toEqual({ stop: 9.375, start: 37.5, equity: 50, over: null });
    expect(runwayOf({ end: 4_700, stop: 4_775, start: 5_000, target: 5_500, equity: 5_500 }).over).toBe("passed");
  });

  it("shows risk against reward, and no reward when there is no target", () => {
    expect(reward(2, 8)).toEqual({ risk: 25, gain: 100, ratio: 4 });
    expect(reward(2, 1)).toEqual({ risk: 100, gain: 50, ratio: 0.5 });
    expect(reward(2, undefined)).toEqual({ risk: 100, gain: null, ratio: null });
  });
});
