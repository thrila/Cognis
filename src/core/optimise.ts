import type { BacktestTrade } from "./backtest.js";
import type { Param } from "./script/script.js";
import { axisOf, type Axis } from "./sweep.js";
import { edgeOf, rMultiples } from "./sizing.js";

// Many versions of a strategy file over up to four of its variables (SPEC.md "Optimisation"):
// which to try, and which results are only noise. Pure, and the same every time.

/** Tests in one request, so each stays quick. */
export const PART_TESTS = 9;
export const MIN_TESTS = 18;
export const MOST_TESTS = 144;
export const MOST_AXES = 4;

/** A variable's values between two bounds the user chose. Null when it is a switch or nothing is left. */
export function axisWithin(p: Param, min: number | undefined, max: number | undefined): Axis | null {
  if (p.range === null || typeof p.value !== "number") return null;
  const { range, value } = p;
  const at = (v: number, round: (x: number) => number): number => Number((range.min + range.step * round((v - range.min) / range.step)).toPrecision(12));
  // Bounds move in to the nearest steps the file has.
  const low = min === undefined ? range.min : Math.max(range.min, at(min, (x) => Math.ceil(x - 1e-9)));
  const high = max === undefined ? range.max : Math.min(range.max, at(max, (x) => Math.floor(x + 1e-9)));
  if (low > high) return null;
  const own = value >= low && value <= high;
  const axis = axisOf({ ...p, value: own ? value : low, range: { min: low, max: high, step: range.step } });
  return axis === null ? null : { ...axis, own: own ? axis.own : -1 };
}

/** The part of a Halton sequence: spreads points evenly without a random number. */
function halton(i: number, base: number): number {
  let [f, r, n] = [1, 0, i];
  while (n > 0) {
    f /= base;
    r += f * (n % base);
    n = Math.floor(n / base);
  }
  return r;
}
const BASES = [2, 3, 5, 7] as const;

/** Every version to try, the file's own values first and none twice (MN-OP-1). At most `tests` of them. */
export function planOf(axes: readonly Axis[], own: readonly number[], tests: number): (readonly number[])[] {
  const seen = new Set<string>();
  const out: (readonly number[])[] = [];
  const add = (v: readonly number[]): void => {
    const key = v.join(" ");
    if (out.length >= tests || seen.has(key)) return;
    seen.add(key);
    out.push(v);
  };
  add(own);
  const all = axes.reduce((n, a) => n * a.values.length, 1);
  const nth = (i: number): number[] => {
    let rest = i;
    return axes.map((a) => {
      const k = rest % a.values.length;
      rest = Math.floor(rest / a.values.length);
      return a.values[k] ?? NaN;
    });
  };
  if (all > tests) for (let i = 1; i <= tests * 20 && out.length < tests; i += 1) add(axes.map((a, k) => a.values[Math.floor(halton(i, BASES[k] ?? 2) * a.values.length)] ?? NaN));
  // Every combination when they fit, and whatever the spread left short.
  for (let i = 0; i < all && out.length < tests; i += 1) add(nth(i));
  return out;
}

/** Why a result says little. */
export type Noise = "few_trades" | "one_trade" | "one_stretch";
export interface Judged {
  /** The average trade in R over each equal third of the period, or null where it made none. */
  readonly thirds: readonly (number | null)[];
  readonly noise: readonly Noise[];
}
export function judge(trades: readonly BacktestTrade[], from: number, to: number, minTrades: number): Judged {
  const r = rMultiples(trades);
  const span = Math.max(1, to - from);
  const thirds = [0, 1, 2].map((k) => {
    const mine = r.filter((_, i) => Math.min(2, Math.max(0, Math.floor((((trades[i]?.openedAt ?? 0) - from) * 3) / span))) === k);
    return mine.length === 0 ? null : edgeOf(mine).expectancy;
  });
  const net = trades.reduce((sum, t) => sum + t.pnl, 0n);
  const best = trades.reduce((m, t) => (t.pnl > m ? t.pnl : m), 0n);
  const noise: Noise[] = [];
  if (trades.length < minTrades) noise.push("few_trades");
  // Only a profit can be a fluke worth warning about; a loss is already a no.
  if (net > 0n && net - best <= 0n) noise.push("one_trade");
  if (net > 0n && thirds.filter((v) => v !== null && v > 0).length < 2) noise.push("one_stretch");
  return { thirds, noise };
}
