import { BPS_DENOMINATOR, type Bps, TokenAmount } from "../model/units.js";

// Constant-product swap, SPEC.md "Shared representation decisions" and
// "Shadow pools and fills". Pure: no I/O, no clock, no randomness.

/** Largest share of the output reserve one swap may take (MN-SP-4). */
export const MAX_TAKE_BPS = 3_000n;

export type SwapError =
  | "non_positive_input"
  | "empty_reserve"
  | "zero_output"
  | "insufficient_liquidity"
  | "out_of_range";

export type SwapResult =
  | { ok: true; amountOut: TokenAmount; reserveIn: TokenAmount; reserveOut: TokenAmount }
  | { ok: false; error: SwapError };

export interface Pool {
  reserveIn: TokenAmount;
  reserveOut: TokenAmount;
  feeBps: Bps;
}

/**
 * Swap amountIn into the pool. The fee stays in the pool, so x * y never falls.
 * out = (x * dy * (10_000 - f)) / (y * 10_000 + dy * (10_000 - f)), rounded down.
 */
export function swap(pool: Pool, amountIn: TokenAmount): SwapResult {
  const x = pool.reserveOut;
  const y = pool.reserveIn;
  if (amountIn <= 0n) return { ok: false, error: "non_positive_input" };
  if (x <= 0n || y <= 0n) return { ok: false, error: "empty_reserve" };

  const inAfterFee = amountIn * (BPS_DENOMINATOR - BigInt(pool.feeBps));
  const out = (x * inAfterFee) / (y * BPS_DENOMINATOR + inAfterFee);

  if (out === 0n) return { ok: false, error: "zero_output" };
  if (out * BPS_DENOMINATOR > x * MAX_TAKE_BPS) return { ok: false, error: "insufficient_liquidity" };

  const amountOut = TokenAmount.safeParse(out);
  const reserveIn = TokenAmount.safeParse(y + amountIn);
  const reserveOut = TokenAmount.safeParse(x - out);
  if (!amountOut.success || !reserveIn.success || !reserveOut.success) {
    return { ok: false, error: "out_of_range" };
  }
  return { ok: true, amountOut: amountOut.data, reserveIn: reserveIn.data, reserveOut: reserveOut.data };
}
