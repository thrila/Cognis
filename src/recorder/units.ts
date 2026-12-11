import { fractionFromNumber, type Fraction } from "../model/decimal.js";
import { Ratio, TokenAmount } from "../model/units.js";

// CoinGecko sends token amounts as JSON numbers and REST prices as decimal strings. Both are
// turned into exact values through their decimal text, never through float arithmetic.

const DECIMAL = /^([0-9]+)(?:\.([0-9]+))?$/;

/** "6838.7966" -> 68387966/10000. Null for anything that is not a plain non-negative decimal. */
export function decimalFraction(text: string): Fraction | null {
  const m = DECIMAL.exec(text);
  if (m === null) return null;
  const frac = m[2] ?? "";
  return { num: BigInt(`${m[1] ?? "0"}${frac}`), den: 10n ** BigInt(frac.length) };
}

/** Whole tokens as a JSON number -> base units, rounded down. Null if not representable. */
export function numberToUnits(value: number, decimals: number): TokenAmount | null {
  if (value < 0) return null;
  const f = fractionFromNumber(value, 400);
  if (f === null) return null;
  const parsed = TokenAmount.safeParse((f.num * 10n ** BigInt(decimals)) / f.den);
  return parsed.success ? parsed.data : null;
}

/** Whole tokens as an exact fraction -> base units, rounded down. */
export function fractionToUnits(f: Fraction, decimals: number): TokenAmount | null {
  if (f.den <= 0n || f.num < 0n) return null;
  const parsed = TokenAmount.safeParse((f.num * 10n ** BigInt(decimals)) / f.den);
  return parsed.success ? parsed.data : null;
}

/** USD per whole token -> micro-USDC per base unit, exact. Null for a zero price. */
export function usdToMicroPerUnit(usdPerToken: Fraction, decimals: number): Ratio | null {
  const parsed = Ratio.safeParse({ num: usdPerToken.num * 1_000_000n, den: usdPerToken.den * 10n ** BigInt(decimals) });
  return parsed.success ? parsed.data : null;
}
