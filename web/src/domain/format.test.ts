import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { spanWords } from "./format.js";

const [MIN, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];

describe("how long a chart covers", () => {
  it("is said in the largest unit that fits", () => {
    expect([12.4 * DAY, DAY, 23.5 * HOUR, 23 * HOUR, 5 * HOUR, HOUR, 59 * MIN, 40 * MIN, 0].map(spanWords)).toEqual(["12 days", "1 day", "1 day", "23 hours", "5 hours", "1 hour", "59 min", "40 min", "0 min"]);
  });
  // What is said is never further than half its unit from the truth.
  it("is close to the truth at every length", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (ms) => {
      const [n, unit = ""] = spanWords(ms).split(" ");
      const size = unit.startsWith("day") ? DAY : unit.startsWith("hour") ? HOUR : MIN;
      expect(Math.abs(Number(n) * size - ms)).toBeLessThanOrEqual(size / 2 + 1);
    }));
  });
});
