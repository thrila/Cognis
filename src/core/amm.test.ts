import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Bps, TokenAmount, U64_MAX } from "../model/units.js";
import { swap, type Pool } from "./amm.js";

// Reference model, written from SPEC.md and not from the formula: the largest output d such
// that the pool's product, counting the fee-reduced input, does not fall:
//   (x - d) * (y * 10_000 + dy * (10_000 - f)) >= x * y * 10_000
function referenceOut(x: bigint, y: bigint, dy: bigint, f: number): bigint {
  const grownIn = y * 10_000n + dy * BigInt(10_000 - f);
  const keeps = (d: bigint): boolean => (x - d) * grownIn >= x * y * 10_000n;
  let lo = 0n;
  let hi = x;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (keeps(mid)) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}

const amount = (min: bigint) => fc.bigInt({ min, max: U64_MAX }).map((v) => TokenAmount.parse(v));
const fee = fc.integer({ min: 0, max: 10_000 }).map((v) => Bps.parse(v));
const pool: fc.Arbitrary<Pool> = fc.record({ reserveIn: amount(1n), reserveOut: amount(1n), feeBps: fee });

const make = (reserveIn: bigint, reserveOut: bigint, feeBps: number): Pool => ({
  reserveIn: TokenAmount.parse(reserveIn),
  reserveOut: TokenAmount.parse(reserveOut),
  feeBps: Bps.parse(feeBps),
});

describe("swap", () => {
  it("pays 90 for 100 into a 1000/1000 pool at 30 bps (hand-worked)", () => {
    // 1000 * 100 * 9970 / (1000 * 10000 + 100 * 9970) = 997000000 / 10997000 = 90.66
    const r = swap(make(1000n, 1000n, 30), TokenAmount.parse(100n));
    expect(r).toEqual({ ok: true, amountOut: 90n, reserveIn: 1100n, reserveOut: 910n });
  });

  it("refuses zero input, dust and an empty reserve", () => {
    expect(swap(make(1000n, 1000n, 30), TokenAmount.parse(0n))).toEqual({ ok: false, error: "non_positive_input" });
    expect(swap(make(1_000_000n, 10n, 30), TokenAmount.parse(1n))).toEqual({ ok: false, error: "zero_output" });
    expect(swap(make(0n, 1000n, 30), TokenAmount.parse(5n))).toEqual({ ok: false, error: "empty_reserve" });
  });

  it("allows exactly 30% of the reserve and refuses one unit more (MN-SP-4)", () => {
    // Fee 0, 1000/1000: dy = 430 gives 430000 / 1430 = 300 (exactly 30%); dy = 431 gives 301.
    expect(swap(make(1000n, 1000n, 0), TokenAmount.parse(430n))).toMatchObject({ ok: true, amountOut: 300n });
    expect(swap(make(1000n, 1000n, 0), TokenAmount.parse(431n))).toEqual({ ok: false, error: "insufficient_liquidity" });
  });

  // MN-SP-2 (reference model): an accepted swap pays exactly the largest output that keeps
  // the product, never more; and the result is accepted exactly when SPEC.md says it must be.
  it("matches the reference model over the full u64 range (MN-SP-2, MN-SP-4)", () => {
    fc.assert(
      fc.property(pool, amount(1n), (p, dy) => {
        const want = referenceOut(p.reserveOut, p.reserveIn, dy, p.feeBps);
        const got = swap(p, dy);
        const overCap = want * 10_000n > p.reserveOut * 3_000n;
        const overflows = p.reserveIn + dy > U64_MAX;
        if (want === 0n) return !got.ok && got.error === "zero_output";
        if (overCap) return !got.ok && got.error === "insufficient_liquidity";
        if (overflows) return !got.ok && got.error === "out_of_range";
        return got.ok && got.amountOut === want;
      }),
      { numRuns: 20_000 },
    );
  });

  // Same check with inputs sized near the reserves, so most swaps are accepted rather than
  // capped: full-range inputs against full-range reserves are mostly refused.
  it("matches the reference model for swaps under the cap", () => {
    const sized = pool.chain((p) =>
      fc.tuple(fc.constant(p), fc.bigInt({ min: 1n, max: p.reserveIn / 2n + 1n }).map((v) => TokenAmount.parse(v))),
    );
    fc.assert(
      fc.property(sized, ([p, dy]) => {
        const got = swap(p, dy);
        const want = referenceOut(p.reserveOut, p.reserveIn, dy, p.feeBps);
        if (!got.ok) return true;
        return got.amountOut === want;
      }),
      { numRuns: 20_000 },
    );
  });

  // MN-SP-1 and MN-SP-3: after any accepted swap, x * y has not fallen and no reserve is zero;
  // reserves move by exactly the amounts swapped.
  it("never lowers x * y or empties a reserve (MN-SP-1, MN-SP-3)", () => {
    fc.assert(
      fc.property(pool, amount(1n), (p, dy) => {
        const got = swap(p, dy);
        if (!got.ok) return true;
        return (
          got.reserveIn * got.reserveOut >= p.reserveIn * p.reserveOut &&
          got.reserveIn > 0n &&
          got.reserveOut > 0n &&
          got.reserveIn === p.reserveIn + dy &&
          got.reserveOut === p.reserveOut - got.amountOut
        );
      }),
      { numRuns: 20_000 },
    );
  });
});
