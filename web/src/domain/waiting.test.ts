import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nextClose, partText } from "./waiting.js";

const part = { left: "heat", op: "<", right: null, a: 42.512345, b: 38, yes: false };
describe("what a run is waiting for", () => {
  it("says what a number is and what it needs to be", () => {
    expect(partText(part)).toBe("heat 42.512, needs < 38");
    expect(partText({ ...part, a: 31, yes: true })).toBe("heat 31 < 38");
    expect(partText({ left: "close", op: ">", right: "trend", a: 47280, b: 48540.25, yes: false })).toBe("close 47,280, needs > trend 48,540.3");
  });
  // MN-WF-4: whatever else is in it, a missing value never reads as a number.
  it("MN-WF-4: says so when there is no value", () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), fc.boolean(), (b, yes) => {
        expect(partText({ ...part, a: null, b, yes })).toMatch(/^heat no value yet(, needs)? < -?[\d.,]+$/);
      }),
    );
  });
  it("names the close of the bar now forming", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 41 }), fc.integer({ min: 300_000, max: 86_400_000 }), (bar, ms) => {
        expect(nextClose([{ symbol: "A", bar: bar - ms, signals: [] }, { symbol: "B", bar, signals: [] }], ms)).toBe(bar + 2 * ms);
      }),
    );
  });
});
