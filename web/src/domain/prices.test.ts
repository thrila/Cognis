import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { barsFor, placeMarks, type Bar, type TradeMark } from "./prices";

const mark = (at: number): TradeMark => ({ at, kind: "in", side: "long", text: "" });

describe("trade marks on bars", () => {
  it("puts every mark on the last bar that began at or before it, and drops earlier ones", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), { maxLength: 60 }), fc.array(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), { maxLength: 30 }), (times, others) => {
        // On a bar's own first moment too: random times almost never land there.
        const ats = [...others, ...times];
        const sorted = [...times].sort((a, b) => a - b);
        const bars = sorted.map((t): Bar => [t, 1, 1, 1, 1]);
        // The plain reference: look at every bar.
        const want = [...ats].sort((a, b) => a - b).flatMap((at) => sorted.filter((t) => t <= at).slice(-1));
        expect(placeMarks(bars, ats.map(mark)).map((p) => p.time)).toEqual(want);
      }),
    );
  });
  it("asks for between 10 and 1,000 bars", () => {
    expect(barsFor(0, 3_600_000 * 200, "1h")).toBe(200);
    expect(barsFor(0, 1, "1h")).toBe(10);
    expect(barsFor(0, 3_600_000 * 9_000, "1h")).toBe(1_000);
  });
});
