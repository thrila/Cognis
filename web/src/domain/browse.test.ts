import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { change, className, shortMint, size, tokenPrice } from "./browse.js";

describe("browsing assets", () => {
  // Invariant: the price shown is within half a percent of the price, however small it is.
  it("never rounds a small price away", () => {
    fc.assert(
      fc.property(fc.double({ min: 1e-14, max: 1e6, noNaN: true }), (v) => {
        const shown = Number(tokenPrice(v).replace(/[$,]/g, ""));
        expect(Math.abs(shown / v - 1)).toBeLessThan(0.006);
      }),
    );
    expect([0.000001935886, 0.5, 1, 1.06372, 9.99996, 10.126, 1534.4, 48059, 1234.567, 0, NaN].map(tokenPrice)).toEqual(["$0.00000194", "$0.5", "$1", "$1.0637", "$10", "$10.13", "$1,534.40", "$48,059", "$1,234.57", "$0", "$0"]);
  });
  it("shortens addresses, and marks a change by more than colour", () => {
    expect([shortMint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), shortMint("SOL")]).toEqual(["DezX…B263", "SOL"]);
    expect([shortMint("A".repeat(11)), size(null), size(1_500_000)]).toEqual(["A".repeat(11), "", "$1.5M"]);
    expect([change(0), change(NaN), change(Infinity)]).toEqual([{ text: "↑ 0.0%", good: true }, { text: "", good: null }, { text: "", good: null }]);
    expect([change(1.25), change(-3), change(null)]).toEqual([{ text: "↑ 1.3%", good: true }, { text: "↓ 3.0%", good: false }, { text: "", good: null }]);
    expect([className("equities"), className("pre_ipo")]).toEqual(["Stocks", "Pre ipo"]);
  });
});
