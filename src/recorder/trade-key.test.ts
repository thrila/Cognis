import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { restSwapIndex, significant, streamSwapIndex } from "./trade-key.js";

// MN-TR-5 (provisional key): the stream and REST backfill give the same swap index for the
// same swap, and different swaps in one transaction get different ones.

/** Decimal text with at most 15 significant digits: a JSON float prints it back unchanged. */
const amountTextArb = fc
  .tuple(fc.bigInt({ min: 1n, max: 999_999_999_999_999n }), fc.integer({ min: 0, max: 18 }))
  .map(([digits, places]) => {
    const s = digits.toString().padStart(places + 1, "0");
    const text = places === 0 ? s : `${s.slice(0, s.length - places)}.${s.slice(s.length - places)}`;
    return text.replace(/^0+(?=\d)/, "");
  });

describe("swap index", () => {
  it("is the same from the stream's float and from REST's decimal string", () => {
    fc.assert(
      fc.property(fc.constantFrom<"buy" | "sell">("buy", "sell"), amountTextArb, amountTextArb, (side, base, quote) => {
        expect(streamSwapIndex(side, Number(base), Number(quote))).toBe(restSwapIndex(side, base, quote));
      }),
      { numRuns: 2_000 },
    );
  });

  it("agrees for a long REST string and its nearest float, as in CoinGecko's example", () => {
    const base = "143935.273709626";
    const quote = "0.0000163982437483064771772377881964738045805120182287899686435405784";
    expect(streamSwapIndex("buy", Number(base), Number(quote))).toBe(restSwapIndex("buy", base, quote));
  });

  it("differs for a different side or a different amount", () => {
    fc.assert(
      fc.property(amountTextArb, amountTextArb, fc.bigInt({ min: 1n, max: 999n }), (base, quote, bump) => {
        const a = restSwapIndex("buy", base, quote);
        expect(restSwapIndex("sell", base, quote)).not.toBe(a);
        // Change the amount in its leading digits: a different swap.
        const bigger = (BigInt(base.replace(".", "")) + bump * 10n ** 9n).toString();
        expect(restSwapIndex("buy", bigger, quote)).not.toBe(restSwapIndex("buy", base.replace(".", ""), quote));
      }),
      { numRuns: 1_000 },
    );
  });

  it("rounds to 12 significant digits, half up", () => {
    expect(significant({ num: 1n, den: 3n })).toBe("333333333333e-12");
    expect(significant({ num: 2n, den: 3n })).toBe("666666666667e-12");
    expect(significant({ num: 9_999_999_999_995n, den: 1n })).toBe("100000000000e2");
    expect(significant({ num: 0n, den: 1n })).toBe("0");
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 30n }), fc.bigInt({ min: 1n, max: 10n ** 20n }), (num, den) => {
        const [digits, exp] = significant({ num, den }).split("e");
        const q = BigInt(digits ?? "0");
        const e = BigInt(exp ?? "0");
        expect(q >= 10n ** 11n && q < 10n ** 12n).toBe(true);
        // |q * 10^e - num/den| <= half a unit in the last place.
        const [n, d] = e >= 0n ? [q * 10n ** e * den, den] : [q * den, 10n ** -e * den];
        const target = e >= 0n ? num : num * 10n ** -e;
        const diff = n - (e >= 0n ? target : target);
        const err = diff < 0n ? -diff : diff;
        const halfUnit = e >= 0n ? (10n ** e * den) / 2n : den / 2n;
        expect(err <= halfUnit + 1n || d === 0n).toBe(true);
      }),
      { numRuns: 1_000 },
    );
  });
});
