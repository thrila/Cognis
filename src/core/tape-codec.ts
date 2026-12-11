import { z } from "zod";
import { Bps, PoolId, Ratio, TokenAmount } from "../model/units.js";
import { canonicalJson } from "./report.js";
import type { TapeFrame } from "./tape.js";

// Frames are stored (D1 tape_frames, R2 tapes) as canonical JSON with bigints as decimal
// strings. Reading one back goes through this schema, so a damaged row is refused rather
// than replayed.

const bigintText = z
  .string()
  .regex(/^-?(0|[1-9][0-9]*)$/, "expected a decimal integer string")
  .transform((s) => BigInt(s));

const fraction = z.strictObject({ num: bigintText, den: bigintText.refine((d) => d > 0n, "den must be positive") });
const ratio = z.strictObject({ num: bigintText, den: bigintText }).pipe(Ratio);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

const BarJson = z.strictObject({
  pool: PoolId,
  reserveBase: bigintText.pipe(TokenAmount),
  reserveQuote: bigintText.pipe(TokenAmount),
  baseDecimals: z.number().int().min(0).max(18),
  feeBps: Bps,
  quoteUsd: ratio,
  volume1hUsd: fraction,
  volume24hUsd: fraction,
  buys: count,
  sells: count,
  lastUpdateTick: count,
});

export const FrameJson = z.strictObject({ tick: count, solUsd: ratio, bars: z.array(BarJson) });

export const encodeFrame = (frame: TapeFrame): string => canonicalJson(frame);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** The frame, or null if the text is not a valid frame. */
export const decodeFrame = (text: string): TapeFrame | null => {
  const parsed = FrameJson.safeParse(parseJson(text));
  return parsed.success ? parsed.data : null;
};
