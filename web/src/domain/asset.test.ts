import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { grouped, signsOf } from "./asset.js";

describe("assets without a logo", () => {
  it("get a sign a person would know", () => {
    expect([signsOf("EURUSD"), signsOf("gold"), signsOf("AMZN"), signsOf("USD"), signsOf(""), signsOf("WTIOIL")]).toEqual([["€", "$"], ["Au"], ["AMZN"], ["$"], ["?"], ["Oil"]]);
    // Six letters that are not two currencies are a name.
    expect(signsOf("COOLEU")).toEqual(["COOL"]);
    fc.assert(fc.property(fc.string(), (s) => signsOf(s).every((x) => x.length > 0 && x.length <= 4)));
  });
  it("are each in exactly one group", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom("major_crypto", "equity", "fx", "new_class", "commodity_other", "pre_ipo")), (classes) => {
        const markets = classes.map((c, i) => ({ class: c, id: i }));
        const out = grouped(markets);
        expect(out.flatMap((g) => g.markets).map((m) => m.id).sort((a, b) => a - b)).toEqual(markets.map((m) => m.id));
        expect(out.every((g) => g.markets.length > 0)).toBe(true);
      }),
    );
  });
});
