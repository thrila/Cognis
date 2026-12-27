import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { change, className, shortMint, tokenPrice } from "./browse.js";

describe("browsing assets", () => {
  // Invariant: the price shown is within half a percent of the price, however small it is.
  it("never rounds a small price away", () => {
    fc.assert(
      fc.property(fc.double({ min: 1e-14, max: 1e6, noNaN: true }), (v) => {
        const shown = Number(tokenPrice(v).replace(/[$,]/g, ""));
        expect(Math.abs(shown / v - 1)).toBeLessThan(0.006);
      }),
    );
    expect([0.000001935886, 0.5, 1234.567, 0, NaN].map(tokenPrice)).toEqual(["$0.00000194", "$0.5", "$1,234.57", "$0", "$0"]);
  });
  it("shortens addresses, and marks a change by more than colour", () => {
    expect([shortMint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), shortMint("SOL")]).toEqual(["DezX…B263", "SOL"]);
    expect([change(1.25), change(-3), change(null)]).toEqual([{ text: "↑ 1.3%", good: true }, { text: "↓ 3.0%", good: false }, { text: "", good: null }]);
    expect([className("equities"), className("pre_ipo")]).toEqual(["Stocks", "Pre ipo"]);
  });
});
