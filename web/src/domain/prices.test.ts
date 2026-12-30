import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { barsFor, legsOf, placeMarks, type Bar, type TradeMark } from "./prices";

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

describe("a trade as one line", () => {
  const deal = (time: number, kind: "in" | "out", good = false): { time: number; mark: TradeMark } => ({ time, mark: { at: time, kind, side: "long", text: "", good } });
  const bars = Array.from({ length: 50 }, (_, i): Bar => [i, 0, 0, 0, i * 10]);
  it("joins an opening to its closing, at the prices there", () => {
    expect(legsOf(bars, [deal(1, "in"), deal(4, "out", true), deal(6, "in"), deal(9, "out")])).toEqual([
      { from: [1, 10], to: [4, 40], good: true },
      { from: [6, 60], to: [9, 90], good: false },
    ]);
  });
  it("leaves out a trade with one end missing, or inside one bar", () => {
    expect(legsOf(bars, [deal(2, "out"), deal(3, "in"), deal(3, "out"), deal(5, "in")])).toEqual([]);
    expect(legsOf(bars, [deal(3, "in"), deal(99, "out"), deal(100, "out")])).toEqual([]);
  });
  // Whatever the marks are, a line runs forward in time and never over another one's.
  it("never overlaps", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 49 }), fc.constantFrom("in" as const, "out" as const)), { maxLength: 40 }), (all) => {
        const legs = legsOf(bars, [...all].sort((a, b) => a[0] - b[0]).map(([t, k]) => deal(t, k)));
        legs.forEach((l, i) => {
          expect(l.from[0]).toBeLessThan(l.to[0]);
          expect(l.from[0]).toBeGreaterThanOrEqual(legs[i - 1]?.to[0] ?? 0);
        });
      }),
    );
  });
});
