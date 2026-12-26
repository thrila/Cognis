import { fractionFromNumber, type Fraction } from "./decimal.js";

// Fixed-point integers for venue execution (SPEC.md "Execution"): prices in 1e-8 USD, sizes in
// 1e-6 base units, money in micro-USD. Venue numbers are read as decimal text, never computed
// on as floats.

export const PRICE_SCALE = 100_000_000n;
export const SIZE_SCALE = 1_000_000n;
export const MICRO_USD = 1_000_000n;
const BPS = 10_000n;

/** num / den rounded half away from zero. den must be positive. */
export const divRound = (num: bigint, den: bigint): bigint => (num < 0n ? -((-num * 2n + den) / (den * 2n)) : (num * 2n + den) / (den * 2n));

/** num / den rounded up. For non-negative num and positive den. */
export const divUp = (num: bigint, den: bigint): bigint => (num + den - 1n) / den;

/** A JSON number as an integer at `scale`, or null when it is not a finite number. */
export function toFixed(value: number, scale: bigint): bigint | null {
  const f = fractionFromNumber(value, 400);
  return f === null ? null : divRound(f.num * scale, f.den);
}

/** Back to a JSON number for the venue, through decimal text. */
export function fromFixed(value: bigint, scale: bigint): number {
  const digits = scale.toString().length - 1;
  const abs = (value < 0n ? -value : value).toString().padStart(digits + 1, "0");
  return Number(`${value < 0n ? "-" : ""}${abs.slice(0, -digits)}.${abs.slice(-digits)}`);
}

/** size x price in micro-USD, rounded half away from zero. */
export const notional = (size: bigint, price: bigint): bigint => divRound(size * price * MICRO_USD, SIZE_SCALE * PRICE_SCALE);

export const bpsOf = (value: bigint, bps: number): bigint => (value * BigInt(bps)) / BPS;

/** `value` moved by `bps` up or down. */
export const shift = (value: bigint, bps: number, up: boolean): bigint => divRound(value * (up ? BPS + BigInt(bps) : BPS - BigInt(bps)), BPS);

export const ratio = (num: bigint, den: bigint): Fraction => (den < 0n ? { num: -num, den: -den } : { num, den });
