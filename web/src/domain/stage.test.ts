import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { roomLeft } from "./stage.js";

describe("the room a run has left", () => {
  // Invariant: the room said is never more than the room to either line, and never negative.
  it("says the room left to the nearer line", () => {
    const usd = fc.double({ min: 0, max: 1e9, noNaN: true });
    fc.assert(
      fc.property(usd, usd, usd, usd, usd, (equity, daily, dayStart, whole, start) => {
        const r = roomLeft({ equity, daily, dayStart, whole, start });
        expect(r.left).toBe(Math.max(0, Math.min(equity - daily, equity - whole)));
        expect(r.percent >= 0 && r.percent <= 100).toBe(true);
      }),
    );
    expect(roomLeft({ equity: 4_950, daily: 4_900, dayStart: 5_000, whole: 4_775, start: 5_000 })).toEqual({ left: 50, line: "day", percent: 50 });
    expect(roomLeft({ equity: 4_800, daily: 4_704, dayStart: 4_800, whole: 4_775, start: 5_000 })).toMatchObject({ left: 25, line: "whole" });
  });
});
