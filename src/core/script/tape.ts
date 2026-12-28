import { PRICE_SCALE } from "../../model/fixed.js";
import type { Candle } from "../../model/venue.js";

// One market's bars as numbers, and the lines worked out from them. A line's value at a bar comes
// from a fixed number of bars up to it, worked out afresh each time and never carried along, so it
// is the same whatever history was loaded (MN-SF-3). Lines are kept by what they say, so the 36
// tests of one request share them.

export type Values = Float64Array;
/** Lines kept per market: with six markets of 3,000 bars, under 20 MB. */
const KEPT_LINES = 120;

export class Tape {
  readonly time: Values;
  readonly open: Values;
  readonly high: Values;
  readonly low: Values;
  readonly close: Values;
  private readonly lines = new Map<string, Values>();
  constructor(candles: readonly Candle[]) {
    const scale = Number(PRICE_SCALE);
    const of = (read: (c: Candle) => bigint): Values => Float64Array.from(candles, (c) => Number(read(c)) / scale);
    this.time = Float64Array.from(candles, (c) => c.time);
    this.open = of((c) => c.open);
    this.high = of((c) => c.high);
    this.low = of((c) => c.low);
    this.close = of((c) => c.close);
  }
  get length(): number {
    return this.close.length;
  }
  /** The line called `key`, worked out for every bar the first time it is asked for. */
  line(key: string, reader: (tape: Tape) => (i: number) => number): Values {
    const kept = this.lines.get(key);
    if (kept !== undefined) return kept;
    const value = reader(this);
    const made = new Float64Array(this.length);
    for (let i = 0; i < made.length; i += 1) made[i] = value(i);
    // The oldest goes when full: it is worked out again if it is wanted again.
    const oldest = this.lines.size >= KEPT_LINES ? this.lines.keys().next().value : undefined;
    if (oldest !== undefined) this.lines.delete(oldest);
    this.lines.set(key, made);
    return made;
  }
}

const tapes = new WeakMap<readonly Candle[], Tape>();
export function tapeOf(candles: readonly Candle[]): Tape {
  const kept = tapes.get(candles);
  if (kept !== undefined) return kept;
  const made = new Tape(candles);
  tapes.set(candles, made);
  return made;
}

/** A reading before the first bar is NaN, which no comparison accepts. */
export const at = (v: Values, i: number): number => v[i] ?? NaN;

export const mean = (v: Values, i: number, n: number): number => {
  let sum = 0;
  for (let k = i - n + 1; k <= i; k += 1) sum += at(v, k);
  return sum / n;
};
/** EMA over 3n bars: the plain average of the first n, then the usual weights. What is older would weigh under 0.3%. */
export const EMA_SPAN = 3;
export const ema = (v: Values, i: number, n: number): number => {
  const first = i - n * EMA_SPAN + 1;
  let e = mean(v, first + n - 1, n);
  const w = 2 / (n + 1);
  for (let k = first + n; k <= i; k += 1) e += w * (at(v, k) - e);
  return e;
};
/** Cutler's RSI: plain sums, so it has no start-up drift. A flat stretch is 50. */
export const rsi = (v: Values, i: number, n: number): number => {
  let gain = 0;
  let loss = 0;
  for (let k = i - n + 1; k <= i; k += 1) {
    const move = at(v, k) - at(v, k - 1);
    if (move > 0) gain += move;
    else loss -= move;
  }
  return gain + loss === 0 ? 50 : (100 * gain) / (gain + loss);
};
export const stdev = (v: Values, i: number, n: number): number => {
  const m = mean(v, i, n);
  let sum = 0;
  for (let k = i - n + 1; k <= i; k += 1) sum += (at(v, k) - m) ** 2;
  return Math.sqrt(sum / n);
};
const edge = (v: Values, i: number, n: number, pick: (a: number, b: number) => number): number => {
  let e = at(v, i);
  for (let k = i - n + 1; k < i; k += 1) e = pick(e, at(v, k));
  return e;
};
export const highest = (v: Values, i: number, n: number): number => edge(v, i, n, Math.max);
export const lowest = (v: Values, i: number, n: number): number => edge(v, i, n, Math.min);
/** The average true range: how far price travels in a bar, gaps included. */
export const atr = (t: Tape, i: number, n: number): number => {
  let sum = 0;
  for (let k = i - n + 1; k <= i; k += 1) sum += Math.max(at(t.high, k), at(t.close, k - 1)) - Math.min(at(t.low, k), at(t.close, k - 1));
  return sum / n;
};
/** Percent from the value n bars ago. */
export const change = (v: Values, i: number, n: number): number => (at(v, i) / at(v, i - n) - 1) * 100;
/** The straight line of best fit through n values: its rise per bar, percent of their average. */
export const slope = (v: Values, i: number, n: number): number => {
  const mid = (n - 1) / 2;
  const m = mean(v, i, n);
  let up = 0;
  let across = 0;
  for (let k = 0; k < n; k += 1) {
    up += (k - mid) * (at(v, i - n + 1 + k) - m);
    across += (k - mid) ** 2;
  }
  return (up / across / m) * 100;
};
/** Where the close stands between the lowest low and highest high of n bars, 0 to 100. A flat stretch is 50. */
export const stoch = (t: Tape, i: number, n: number): number => {
  const [top, bottom] = [highest(t.high, i, n), lowest(t.low, i, n)];
  return top === bottom ? 50 : ((at(t.close, i) - bottom) / (top - bottom)) * 100;
};
/** Directional movement over n bars, plain sums: 100 when every push went one way, 0 when they cancel. */
export const dx = (t: Tape, i: number, n: number): number => {
  let plus = 0;
  let minus = 0;
  for (let k = i - n + 1; k <= i; k += 1) {
    const [up, down] = [at(t.high, k) - at(t.high, k - 1), at(t.low, k - 1) - at(t.low, k)];
    if (up > down && up > 0) plus += up;
    else if (down > up && down > 0) minus += down;
  }
  // Both are shares of the same true range, which cancels out.
  return plus + minus === 0 ? 0 : (100 * Math.abs(plus - minus)) / (plus + minus);
};
/** The share of the n values before this one that are below it, 0 to 100. */
export const rank = (v: Values, i: number, n: number): number => {
  const now = at(v, i);
  let below = 0;
  for (let k = i - n; k < i; k += 1) {
    const x = at(v, k);
    if (!Number.isFinite(x)) return NaN;
    if (x < now) below += 1;
  }
  return Number.isFinite(now) ? (below / n) * 100 : NaN;
};
/** How many standard deviations the value is from its average; a flat stretch is 0. */
export const zscore = (v: Values, i: number, n: number): number => {
  const sd = stdev(v, i, n);
  const m = mean(v, i, n);
  // Equal values still differ from their average by rounding: that is flat, not a move.
  return sd <= Math.abs(m) * 1e-12 ? 0 : (at(v, i) - m) / sd;
};
