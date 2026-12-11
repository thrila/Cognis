import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { P1, P2 } from "../../test/fixtures.js";
import { Bps, Ratio, TokenAmount, U64_MAX } from "../model/units.js";
import { BarBuilder, DRIFT_LIMIT_BPS, type Anchor } from "./bars.js";
import { decimalFraction, numberToUnits } from "./units.js";

const SOL = Ratio.parse({ num: 1n, den: 5_000n });
const QUOTE_USD = Ratio.parse({ num: 1n, den: 5_000n });
const amt = (n: bigint) => TokenAmount.parse(n);
const anchorOf = (base: bigint, quote: bigint, fromUsdSplit = false): Anchor => ({ reserveBase: amt(base), reserveQuote: amt(quote), quoteUsd: QUOTE_USD, fromUsdSplit });
const builder = () => {
  const b = new BarBuilder([
    { pool: P1, baseDecimals: 6, feeBps: Bps.parse(25) },
    { pool: P2, baseDecimals: 9, feeBps: Bps.parse(30) },
  ]);
  b.setSolUsd(SOL);
  b.anchor(P1, anchorOf(1_000_000_000n, 5_000_000_000n));
  b.anchor(P2, anchorOf(2_000_000_000n, 1_000_000_000n));
  return b;
};

const swapArb = fc.record({
  pool: fc.constantFrom(P1, P2),
  side: fc.constantFrom<"buy" | "sell">("buy", "sell"),
  baseUnits: fc.bigInt({ min: 0n, max: 3_000_000_000n }).map(amt),
  quoteUnits: fc.bigInt({ min: 0n, max: 6_000_000_000n }).map(amt),
});

describe("bar builder", () => {
  // MN-TR-2.
  it("emit frames with strictly increasing ticks, whatever order ticks are closed in", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 50 }), { maxLength: 60 }), (ticks) => {
        const b = builder();
        const out = ticks.map((t) => b.close(t, true)).filter((f) => f !== null).map((f) => f.tick);
        out.slice(1).forEach((t, i) => expect(t).toBeGreaterThan(out[i] ?? -1));
      }),
    );
  });

  // MN-TR-6.
  it("record every disconnected second as a gap with stale bars, and no connected second", () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 80 }), fc.array(swapArb, { maxLength: 30 }), (live, swaps) => {
        const b = builder();
        live.forEach((connected, tick) => {
          const s = swaps[tick % Math.max(1, swaps.length)];
          if (s !== undefined && connected) b.trade(s.pool, s);
          const f = b.close(tick, connected);
          expect(f).not.toBeNull();
          for (const bar of f?.bars ?? []) {
            if (connected) expect(bar.lastUpdateTick).toBe(tick);
            // At tick 0 the anchor is the only data there is, so staleness shows from tick 1.
            else if (tick > 0) expect(bar.lastUpdateTick).toBeLessThan(tick);
          }
        });
        const gaps = b.gapsSoFar();
        live.forEach((connected, tick) => {
          const inGaps = gaps.filter((g) => g.fromTick <= tick && tick <= g.toTick).length;
          expect(inGaps).toBe(connected ? 0 : 1);
        });
      }),
      { numRuns: 300 },
    );
  });

  it("apply each swap to the reserves exactly and never empty a side", () => {
    fc.assert(
      fc.property(fc.array(swapArb, { maxLength: 40 }), (swaps) => {
        const b = builder();
        let tick = 0;
        for (const s of swaps) {
          const before = b.close(tick++, true)?.bars.find((x) => x.pool === s.pool);
          b.trade(s.pool, s);
          const after = b.close(tick++, true)?.bars.find((x) => x.pool === s.pool);
          if (before === undefined || after === undefined) throw new Error("pool missing");
          const [inSide, outSide] = s.side === "buy" ? (["reserveQuote", "reserveBase"] as const) : (["reserveBase", "reserveQuote"] as const);
          const inUnits = s.side === "buy" ? s.quoteUnits : s.baseUnits;
          const outUnits = s.side === "buy" ? s.baseUnits : s.quoteUnits;
          expect(after[inSide]).toBe(before[inSide] + inUnits);
          expect(after[outSide]).toBe(outUnits >= before[outSide] ? 1n : before[outSide] - outUnits);
          expect(after[s.side === "buy" ? "buys" : "sells"]).toBe(1);
          expect(after[s.side === "buy" ? "sells" : "buys"]).toBe(0);
        }
      }),
    );
  });

  it("measure drift against the anchor and flag a pool approximate above 50 bps", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1_000n, max: 10n ** 15n }), fc.integer({ min: -500, max: 500 }), fc.boolean(), (reserve, moveBps, split) => {
        const b = new BarBuilder([{ pool: P1, baseDecimals: 6, feeBps: Bps.parse(25) }]);
        expect(b.anchor(P1, anchorOf(reserve, reserve))).toBeNull();
        const moved = reserve + (reserve * BigInt(moveBps)) / 10_000n;
        const drift = b.anchor(P1, anchorOf(moved, reserve, split));
        // Oracle: |reserve - moved| / moved, rounded up, in bps.
        const diff = reserve > moved ? reserve - moved : moved - reserve;
        const expected = Number((diff * 10_000n + moved - 1n) / moved);
        expect(drift).toBe(Math.min(expected, 10_000));
        expect(b.status()[0]?.approximate).toBe(split || expected > DRIFT_LIMIT_BPS);
      }),
    );
  });

  it("emit nothing before a pool is anchored and a SOL price is known, and drop pools", () => {
    const b = new BarBuilder([{ pool: P1, baseDecimals: 6, feeBps: Bps.parse(25) }]);
    expect(b.trade(P1, { side: "buy", baseUnits: amt(1n), quoteUnits: amt(1n) })).toBe(false);
    expect(b.close(0, true)).toBeNull();
    b.anchor(P1, anchorOf(10n, 10n));
    expect(b.close(1, true)).toBeNull();
    b.setSolUsd(SOL);
    expect(b.close(2, true)?.bars).toHaveLength(1);
    b.drop(P1);
    expect(b.close(3, true)).toBeNull();
  });
});

describe("recorder units", () => {
  it("convert JSON amounts to base units through their decimal text, rounding down", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 ** 9 }), fc.integer({ min: 0, max: 999_999 }), fc.integer({ min: 0, max: 12 }), (whole, micro, decimals) => {
        const text = `${whole}.${String(micro).padStart(6, "0")}`;
        const units = numberToUnits(Number(text), decimals);
        // Oracle on the text: shift the decimal point and cut.
        const digits = `${whole}${String(micro).padStart(6, "0")}`;
        const shifted = decimals >= 6 ? BigInt(digits) * 10n ** BigInt(decimals - 6) : BigInt(digits) / 10n ** BigInt(6 - decimals);
        expect(units).toBe(shifted > U64_MAX ? null : shifted);
      }),
      { numRuns: 1_000 },
    );
    expect(numberToUnits(-1, 6)).toBeNull();
    expect(numberToUnits(1e-7, 9)).toBe(100n);
    expect(numberToUnits(1e30, 9)).toBeNull();
    expect(decimalFraction("6838.7966")).toEqual({ num: 68_387_966n, den: 10_000n });
    for (const bad of ["", "1e5", "-1", " 1", ".5", "1."]) expect(decimalFraction(bad)).toBeNull();
  });
});
