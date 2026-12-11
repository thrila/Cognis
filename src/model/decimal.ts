// Exact decimals for thresholds that agents write as JSON numbers (SPEC.md "Shared
// representation decisions": prices are never floats inside the engine).

/** A signed exact fraction. den is always positive. */
export interface Fraction {
  readonly num: bigint;
  readonly den: bigint;
}

const NUMBER_TEXT = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

/**
 * Read a JSON number as the decimal it was written as, e.g. 0.0000004 -> 4 / 10_000_000.
 * Works on the number's shortest round-trip text (String(n), including exponent form), so no
 * float arithmetic is involved. Returns null for NaN and infinities, and when the value has
 * more than maxDecimals decimal places.
 */
export function fractionFromNumber(value: number, maxDecimals: number): Fraction | null {
  if (!Number.isFinite(value)) return null;
  const match = NUMBER_TEXT.exec(String(value));
  if (match === null) return null;
  const sign = match[1] === "-" ? -1n : 1n;
  const digits = `${match[2] ?? "0"}${match[3] ?? ""}`;
  const exponent = Number(match[4] ?? "0") - (match[3] ?? "").length;
  if (exponent >= 0) return { num: sign * BigInt(digits) * 10n ** BigInt(exponent), den: 1n };
  if (-exponent > maxDecimals) return null;
  return { num: sign * BigInt(digits), den: 10n ** BigInt(-exponent) };
}

/** Sign of a - b, exactly. */
export function compareFractions(a: Fraction, b: Fraction): -1 | 0 | 1 {
  const left = a.num * b.den;
  const right = b.num * a.den;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** a as decimal text with `places` digits after the point, rounded toward zero. Display only. */
export function fractionText(a: Fraction, places: number): string {
  const neg = a.num < 0n !== a.den < 0n && a.num !== 0n;
  const num = a.num < 0n ? -a.num : a.num;
  const den = a.den < 0n ? -a.den : a.den;
  const scale = 10n ** BigInt(places);
  const scaled = (num * scale) / den;
  const whole = (scaled / scale).toString();
  const frac = places === 0 ? "" : `.${(scaled % scale).toString().padStart(places, "0")}`;
  return `${neg && scaled !== 0n ? "-" : ""}${whole}${frac}`;
}
