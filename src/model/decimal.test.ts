import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareFractions, fractionFromNumber, fractionText } from "./decimal.js";

function asText(num: bigint, den: bigint): string {
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const digits = den.toString().length - 1;
  const whole = abs / den;
  const frac = (abs % den).toString().padStart(digits, "0");
  return `${neg ? "-" : ""}${whole}${digits > 0 ? `.${frac}` : ""}`;
}

describe("fractionFromNumber", () => {
  it("reads written decimals exactly", () => {
    expect(fractionFromNumber(0.0000004, 18)).toEqual({ num: 4n, den: 10_000_000n });
    expect(fractionFromNumber(-40, 2)).toEqual({ num: -40n, den: 1n });
    expect(fractionFromNumber(12.5, 2)).toEqual({ num: 125n, den: 10n });
    expect(fractionFromNumber(1e21, 0)).toEqual({ num: 10n ** 21n, den: 1n });
    expect(fractionFromNumber(0.123, 2)).toBeNull();
    expect(fractionFromNumber(Number.NaN, 2)).toBeNull();
    expect(fractionFromNumber(Number.NEGATIVE_INFINITY, 2)).toBeNull();
  });

  // Invariant: an accepted fraction, written out as a decimal and read back by JavaScript,
  // is the same double; so the fraction is exactly the decimal the agent wrote.
  it("round-trips every finite double it accepts", () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (v) => {
        const f = fractionFromNumber(v, 400);
        if (f === null) return false;
        return Number(asText(f.num, f.den)) === v && f.den > 0n;
      }),
      { numRuns: 20_000 },
    );
  });

  it("refuses more decimal places than allowed", () => {
    fc.assert(
      fc.property(fc.integer({ min: -(10 ** 9), max: 10 ** 9 }), fc.integer({ min: 0, max: 6 }), (n, places) => {
        const v = n / 10 ** places;
        const f = fractionFromNumber(v, places);
        const g = fractionFromNumber(v, Math.max(0, places - 1));
        const needs = n % 10 !== 0 && places > 0;
        return f !== null && (needs ? g === null : true);
      }),
      { numRuns: 10_000 },
    );
  });
});

describe("compareFractions", () => {
  // Reference: for integers below 2^25 the cross products stay below 2^53, so plain number
  // arithmetic is exact and gives the right sign.
  it("agrees with exact number comparison", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(2 ** 25), max: 2 ** 25 }),
        fc.integer({ min: 1, max: 2 ** 25 }),
        fc.integer({ min: -(2 ** 25), max: 2 ** 25 }),
        fc.integer({ min: 1, max: 2 ** 25 }),
        (a, b, c, d) => compareFractions({ num: BigInt(a), den: BigInt(b) }, { num: BigInt(c), den: BigInt(d) }) === Math.sign(a * d - c * b),
      ),
      { numRuns: 20_000 },
    );
  });
});

describe("fractionText", () => {
  // Invariant: the text parses back to a value within one unit in the last place, toward zero.
  it("truncates toward zero at the given places", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }), fc.bigInt({ min: 1n, max: 10n ** 20n }), fc.integer({ min: 0, max: 12 }), (num, den, places) => {
        const text = fractionText({ num, den }, places);
        const back = BigInt(text.replace(".", "").replace(/^-?0+(?=\d)/, (m) => (m.startsWith("-") ? "-" : "")));
        const exact = (num * 10n ** BigInt(places)) / den; // bigint division truncates toward zero
        return back === exact && (places === 0 ? !text.includes(".") : text.split(".")[1]?.length === places);
      }),
    );
    expect(fractionText({ num: 1n, den: 3n }, 2)).toBe("0.33");
    expect(fractionText({ num: -1n, den: 3n }, 2)).toBe("-0.33");
    expect(fractionText({ num: -1n, den: 300n }, 2)).toBe("0.00");
    expect(fractionText({ num: 12345n, den: 1n }, 0)).toBe("12345");
  });
});
