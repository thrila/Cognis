import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sentTrades } from "./sent.js";

const NOW = 1_800_000_000_000;
describe("trades already signed", () => {
  // Invariant: a signature is given back until it is forgotten, and is called lost only after five minutes.
  it("are kept, and lost only when they can no longer land", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^ask_[a-z0-9]{10}$/), fc.stringMatching(/^[1-9A-HJ-NP-Za-km-z]{86,88}$/), fc.integer({ min: 0, max: 3_600_000 }), (ask, signature, later) => {
        sentTrades.keep(ask, signature, NOW);
        expect(sentTrades.get(ask)).toBe(signature);
        expect(sentTrades.lost(ask, NOW + later)).toBe(later > 300_000);
        sentTrades.forget(ask);
        expect([sentTrades.get(ask), sentTrades.lost(ask, NOW * 2)]).toEqual([null, false]);
      }),
    );
  });
});
