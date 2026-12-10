import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Bps, MicroUsdc, PercentAsBps, Tick, TimestampMs, TokenAmount, U64_MAX } from "./units.js";

function percentText(bps: number): number {
  return Number(`${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}`);
}

describe("PercentAsBps", () => {
  it("turns 12.5 into 1250 and 0.29 into 29", () => {
    expect(PercentAsBps.parse(12.5)).toBe(1250);
    expect(PercentAsBps.parse(0.29)).toBe(29);
    expect(PercentAsBps.parse(100)).toBe(10_000);
  });

  // Exhaustive over the whole domain (AGENTS.md section 11): every percent with at most two
  // decimals from 0 to 100 maps to exactly its basis points.
  it("maps every 0.00..100.00 percent to its bps (exhaustive, 10,001 values)", () => {
    for (let bps = 0; bps <= 10_000; bps += 1) {
      const got = PercentAsBps.safeParse(percentText(bps));
      expect(got.success && got.data).toBe(bps);
    }
  });

  // Exhaustive: every value with a non-zero third decimal from 0 to 100 is refused.
  it("refuses every percent finer than 0.01 (exhaustive, 90,000 values)", () => {
    const accepted: number[] = [];
    for (let k = 0; k <= 100_000; k += 1) {
      if (k % 10 === 0) continue;
      if (PercentAsBps.safeParse(k / 1000).success) accepted.push(k / 1000);
    }
    expect(accepted).toEqual([]);
  }, 60_000);

  // Errors must say what is allowed (docs/mvp-spec.md "Errors that fix themselves").
  it("says what is allowed when it refuses", () => {
    const fine = PercentAsBps.safeParse(12.345);
    const high = PercentAsBps.safeParse(150);
    expect(fine.success).toBe(false);
    expect(high.success).toBe(false);
    expect(fine.error?.issues).toMatchObject([{ code: "custom", message: "percent must be 0 to 100 with at most 2 decimals, e.g. 12.5" }]);
    expect(high.error?.issues).toMatchObject([{ code: "custom", message: "percent must be 0 to 100" }]);
  });

  it("refuses above 100, negatives and exponent forms", () => {
    for (const v of [100.01, 101, -1, -0.5, 1e-7, 1e21, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(PercentAsBps.safeParse(v).success).toBe(false);
    }
  });

  // Invariant: any double that is accepted is exactly bps / 100, and bps is within 0..10_000.
  it("accepts a double only when it equals its bps / 100", () => {
    fc.assert(
      fc.property(fc.double(), (v) => {
        const got = PercentAsBps.safeParse(v);
        if (!got.success) return true;
        return got.data >= 0 && got.data <= 10_000 && got.data / 100 === v;
      }),
      { numRuns: 20_000 },
    );
  });
});

// Invariant for every unit schema: a value is accepted exactly when it is within the range
// SPEC.md gives for that unit. Generators run well past both ends of each range.
describe("unit schemas", () => {
  it("accept integers exactly within their range", () => {
    const cases = [
      { schema: Bps, max: 10_000 },
      { schema: Tick, max: Number.MAX_SAFE_INTEGER },
      { schema: TimestampMs, max: Number.MAX_SAFE_INTEGER },
    ];
    for (const { schema, max } of cases) {
      fc.assert(
        fc.property(fc.oneof(fc.integer({ min: -20_000, max: 20_000 }), fc.double(), fc.constantFrom(0, max, max + 1, -1)), (v) => {
          const inRange = Number.isInteger(v) && v >= 0 && v <= max;
          return schema.safeParse(v).success === inRange;
        }),
        { numRuns: 5_000 },
      );
    }
  });

  it("accept bigints exactly within 0..u64", () => {
    for (const schema of [TokenAmount, MicroUsdc]) {
      fc.assert(
        fc.property(fc.oneof(fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }), fc.constantFrom(0n, -1n, U64_MAX, U64_MAX + 1n)), (v) => {
          return schema.safeParse(v).success === (v >= 0n && v <= U64_MAX);
        }),
        { numRuns: 5_000 },
      );
    }
  });
});
