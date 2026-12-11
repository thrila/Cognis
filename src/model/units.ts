import { z } from "zod";

// SPEC.md "Shared representation decisions". Every value here is made only through its
// schema, so holding one proves the check ran (AGENTS.md section 5).

export const U64_MAX = 2n ** 64n - 1n;

/** Token amount in the mint's smallest unit. SPL amounts are u64. */
export const TokenAmount = z.bigint().min(0n).max(U64_MAX).brand<"TokenAmount">();
export type TokenAmount = z.infer<typeof TokenAmount>;

/** USDC balance in micro-USDC (6 decimals). Never negative (MN-SP-5). */
export const MicroUsdc = z.bigint().min(0n).max(U64_MAX).brand<"MicroUsdc">();
export type MicroUsdc = z.infer<typeof MicroUsdc>;

export const BPS_DENOMINATOR = 10_000n;

/** Basis points, 0..10_000 (1 bp = 0.01%). */
export const Bps = z.number().int().min(0).max(10_000).brand<"Bps">();
export type Bps = z.infer<typeof Bps>;

/** Engine tick: a non-negative safe integer (1 tick = 1 second). */
export const Tick = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).brand<"Tick">();
export type Tick = z.infer<typeof Tick>;

/** UTC milliseconds from the injected Clock. */
export const TimestampMs = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).brand<"TimestampMs">();
export type TimestampMs = z.infer<typeof TimestampMs>;

const PERCENT_TEXT = /^(\d{1,3})(?:\.(\d{1,2}))?$/;

/**
 * Agent-facing percent (0..100, at most 2 decimals) to basis points.
 * Reads the number's decimal text instead of multiplying, so 0.29 gives 29 bps, not 28.
 * Anything finer than 0.01% or written in exponent form is rejected.
 */
export const PercentAsBps = z.number().transform((value, ctx) => {
  const match = PERCENT_TEXT.exec(String(value));
  const whole = match?.[1];
  if (whole === undefined) {
    ctx.addIssue({ code: "custom", message: "percent must be 0 to 100 with at most 2 decimals, e.g. 12.5" });
    return z.NEVER;
  }
  const fraction = (match?.[2] ?? "").padEnd(2, "0");
  const bps = Number(whole) * 100 + Number(fraction);
  const parsed = Bps.safeParse(bps);
  if (!parsed.success) {
    ctx.addIssue({ code: "custom", message: "percent must be 0 to 100" });
    return z.NEVER;
  }
  return parsed.data;
});

/** A positive exact ratio, e.g. micro-USDC per quote base unit. */
export const Ratio = z
  .object({ num: z.bigint().min(1n), den: z.bigint().min(1n) })
  .brand<"Ratio">();
export type Ratio = z.infer<typeof Ratio>;

/** A pool's on-chain address (base58). */
export const PoolId = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).brand<"PoolId">();
export type PoolId = z.infer<typeof PoolId>;

/** Solana base fee per signature, in lamports (SPEC.md "Shadow pools and fills"). */
export const BASE_FEE_LAMPORTS = 5_000n;
