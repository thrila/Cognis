import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ALL, dateText, dayOf, periodBody, periodProblem } from "./period.js";

const DAY = 86_400_000;
describe("the period a person picks", () => {
  it("is sent as moments, with both days in it", () => {
    expect(periodBody(ALL)).toBeUndefined();
    expect(periodBody({ kind: "last", bars: 500 })).toEqual({ bars: 500 });
    expect(periodBody({ kind: "dates", from: "1970-01-02", to: "1970-01-04" })).toEqual({ from: DAY, to: 4 * DAY });
    expect(periodBody({ kind: "dates", from: "", to: "1970-01-04" })).toEqual({ to: 4 * DAY });
    expect([dayOf("2026-02-30"), dayOf("26-1-1"), dayOf(""), dayOf("1970-01-01")]).toEqual([null, null, null, 0]);
  });
  it("says what is wrong before it is sent", () => {
    const say = (from: string, to: string, tf = "1h") => periodProblem({ kind: "dates", from, to }, tf);
    expect([periodProblem(ALL, "1h"), periodProblem({ kind: "last", bars: 1 }, "1h")]).toEqual([null, null]);
    expect(say("", "2026-01-01")).toBe("Pick both days.");
    expect(say("2026-01-02", "2026-01-01")).toBe("It must end after it starts.");
    expect(say("2026-01-01", "2026-01-02")).toBe("Too short: that is 48 bars of 1 hour, and a test needs 50.");
    expect(say("2026-01-01", "2026-01-03")).toBeNull();
    expect(say("2026-01-01", "2026-01-01", "15m")).toBeNull();
    expect(say("2026-01-01", "2026-01-08", "4h")).toContain("48 bars");
  });
  // Invariant: any two days in order become a period of whole days that starts and ends on them.
  it("keeps the days picked", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2_900_000 }), fc.integer({ min: 0, max: 20_000 }), (d, long) => {
        const p = periodBody({ kind: "dates", from: dateText(d * DAY), to: dateText((d + long) * DAY) });
        expect(p).toEqual({ from: d * DAY, to: (d + long + 1) * DAY });
      }),
    );
  });
});
