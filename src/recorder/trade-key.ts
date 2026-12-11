import type { Fraction } from "../model/decimal.js";
import { fractionFromNumber } from "../model/decimal.js";
import { decimalFraction } from "./units.js";

// The swap index for the trades key (tape, pool, tx hash, swap index) (MN-TR-5).
//
// CoinGecko's stream sends no swap index (RELIABILITY-LOG.md, "MN-TR-5 cannot be checked"),
// so the index is derived the same way from the stream and from REST backfill: a hash of the
// side and both amounts, each rounded to 12 significant digits, so a JSON float and the
// longer decimal string REST sends for the same swap give the same index. Two different swaps
// in one transaction get different indexes; a repeated or backfilled copy gets the same one.
// Two swaps with the same side and amounts in one transaction share an index and are stored
// once. PROVISIONAL until the owner settles MN-TR-5 (checklist section 0).

export const SIGNIFICANT_DIGITS = 12;

/** A non-negative fraction rounded half-up to `digits` significant digits, as "digits e exp". */
export function significant(f: Fraction, digits = SIGNIFICANT_DIGITS): string {
  if (f.num <= 0n || f.den <= 0n) return "0";
  // Scale so that the integer part has exactly `digits` digits, then round.
  let exp = 0;
  let num = f.num;
  let den = f.den;
  const lower = 10n ** BigInt(digits - 1);
  const upper = 10n ** BigInt(digits);
  while (num / den >= upper) {
    den *= 10n;
    exp += 1;
  }
  while (num / den < lower) {
    num *= 10n;
    exp -= 1;
  }
  let q = (num * 2n + den) / (den * 2n);
  if (q >= upper) {
    q /= 10n;
    exp += 1;
  }
  return `${q.toString()}e${exp}`;
}

/** FNV-1a, 32 bits: stable across runs and platforms, unlike anything seeded. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function swapIndex(side: "buy" | "sell", base: Fraction, quote: Fraction): number {
  return fnv1a(`${side}|${significant(base)}|${significant(quote)}`);
}

/** From a stream message: amounts are JSON numbers in whole tokens. */
export function streamSwapIndex(side: "buy" | "sell", base: number, quote: number): number | null {
  const b = fractionFromNumber(base, 400);
  const q = fractionFromNumber(quote, 400);
  return b === null || q === null ? null : swapIndex(side, b, q);
}

/** From REST backfill: amounts are decimal strings in whole tokens. */
export function restSwapIndex(side: "buy" | "sell", base: string, quote: string): number | null {
  const b = decimalFraction(base);
  const q = decimalFraction(quote);
  return b === null || q === null ? null : swapIndex(side, b, q);
}
