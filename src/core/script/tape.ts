import { PRICE_SCALE } from "../../model/fixed.js";
import type { Candle } from "../../model/venue.js";

// One market's bars as numbers, and the lines worked out from them. A line's value at a bar comes
// from a fixed number of bars up to it, worked out afresh each time and never carried along, so it
// is the same whatever history was loaded (MN-SF-3). Lines are kept by what they say, so the 36
// tests of one request share them.

export type Values = Float64Array;
/** Every market a run was given, by symbol, so one can be read while another is judged. */
export type Others = ReadonlyMap<string, readonly Candle[]>;
const NO_OTHERS: Others = new Map();
/** Lines kept per market: with six markets of 3,000 bars, under 20 MB. */
const KEPT_LINES = 120;

export class Tape {
  readonly time: Values;
  readonly open: Values;
  readonly high: Values;
  readonly low: Values;
  readonly close: Values;
  /** NaN where it is not known. */
  readonly volume: Values;
  private readonly lines = new Map<string, Values>();
  constructor(
    candles: readonly Candle[],
    private readonly others: Others = NO_OTHERS,
  ) {
    const scale = Number(PRICE_SCALE);
    const of = (read: (c: Candle) => bigint): Values => Float64Array.from(candles, (c) => Number(read(c)) / scale);
    this.time = Float64Array.from(candles, (c) => c.time);
    this.open = of((c) => c.open);
    this.high = of((c) => c.high);
    this.low = of((c) => c.low);
    this.close = of((c) => c.close);
    this.volume = Float64Array.from(candles, (c) => (c.volume === undefined ? NaN : Number(c.volume) / scale));
  }
  /** Another market's bars, when they were given. */
  other(symbol: string): Tape | null {
    const bars = this.others.get(symbol);
    return bars === undefined ? null : tapeOf(bars);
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

const tapes = new WeakMap<Others, WeakMap<readonly Candle[], Tape>>();
/** One tape per list of bars and markets beside it, so its lines are worked out once. The bars must not change. */
export function tapeOf(candles: readonly Candle[], others: Others = NO_OTHERS): Tape {
  const mine = tapes.get(others) ?? new WeakMap<readonly Candle[], Tape>();
  tapes.set(others, mine);
  const kept = mine.get(candles);
  if (kept !== undefined) return kept;
  const made = new Tape(candles, others);
  mine.set(candles, made);
  return made;
}

/** Where a market's bar that opened at `time` is, or -1. */
export function indexAt(candles: readonly Pick<Candle, "time">[], time: number): number {
  let [low, high] = [0, candles.length - 1];
  while (low <= high) {
    const mid = (low + high) >> 1;
    const at = candles[mid]?.time ?? NaN;
    if (at === time) return mid;
    if (at < time) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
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

export const total = (v: Values, i: number, n: number): number => {
  let sum = 0;
  for (let k = i - n + 1; k <= i; k += 1) sum += at(v, k);
  return sum;
};
/** The newest of n values weighs n, the oldest 1. */
export const wma = (v: Values, i: number, n: number): number => {
  let sum = 0;
  for (let k = 1; k <= n; k += 1) sum += k * at(v, i - n + k);
  return sum / ((n * (n + 1)) / 2);
};
/** The value that `share` percent of the n are at or below, drawn straight between the two nearest. */
export const quantile = (v: Values, i: number, n: number, share: number): number => {
  const sorted = new Float64Array(n);
  for (let k = 0; k < n; k += 1) {
    const x = at(v, i - k);
    // A sort would hide it at the end.
    if (!Number.isFinite(x)) return NaN;
    sorted[k] = x;
  }
  sorted.sort();
  const place = (share / 100) * (n - 1);
  const below = Math.floor(place);
  const low = at(sorted, below);
  return place === below ? low : low + (place - below) * (at(sorted, below + 1) - low);
};
export const median = (v: Values, i: number, n: number): number => quantile(v, i, n, 50);
/** How straight the way was: 100 when every step of n went one way, 0 when it ended where it began. */
export const efficiency = (v: Values, i: number, n: number): number => {
  let way = 0;
  for (let k = i - n + 1; k <= i; k += 1) way += Math.abs(at(v, k) - at(v, k - 1));
  return way === 0 ? 0 : (100 * Math.abs(at(v, i) - at(v, i - n))) / way;
};
/** Bars since the highest, or lowest, of n values; the later one when two are equal. */
const ago = (v: Values, i: number, n: number, beats: (a: number, b: number) => boolean): number => {
  let best = i;
  for (let k = i; k > i - n; k -= 1) {
    if (!Number.isFinite(at(v, k))) return NaN;
    if (beats(at(v, k), at(v, best))) best = k;
  }
  return i - best;
};
export const sinceHigh = (v: Values, i: number, n: number): number => ago(v, i, n, (a, b) => a > b);
export const sinceLow = (v: Values, i: number, n: number): number => ago(v, i, n, (a, b) => a < b);
/** What two lines do together over n bars: the sums that correlation and beta are made of. */
const together = (a: Values, b: Values, i: number, n: number): { ab: number; aa: number; bb: number } => {
  const [p, q] = [mean(a, i, n), mean(b, i, n)];
  let [ab, aa, bb] = [0, 0, 0];
  for (let k = i - n + 1; k <= i; k += 1) {
    const [x, y] = [at(a, k) - p, at(b, k) - q];
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  // Equal values still differ from their average by rounding: that is flat, not a move.
  const flat = (sum: number, m: number): number => (sum <= n * (m * 1e-12) ** 2 ? 0 : sum);
  return { ab, aa: flat(aa, p), bb: flat(bb, q) };
};
/** -1 to 1; 0 when either line is flat. */
export const corr = (a: Values, b: Values, i: number, n: number): number => {
  const { ab, aa, bb } = together(a, b, i, n);
  return aa === 0 || bb === 0 ? 0 : Math.max(-1, Math.min(1, ab / Math.sqrt(aa * bb)));
};
/** How much the first moves for one of the second; 0 when the second is flat. */
export const beta = (a: Values, b: Values, i: number, n: number): number => {
  const { ab, bb } = together(a, b, i, n);
  return bb === 0 ? 0 : ab / bb;
};
/** Where closes land in their bars, averaged over n: 100 at every high, -100 at every low. */
export const pressure = (t: Tape, i: number, n: number): number => {
  let sum = 0;
  for (let k = i - n + 1; k <= i; k += 1) {
    const [high, low] = [at(t.high, k), at(t.low, k)];
    sum += high === low ? 0 : (2 * at(t.close, k) - high - low) / (high - low);
  }
  return (100 * sum) / n;
};
/** Parkinson's: how much price moves in a bar, percent, from how wide the bars are. */
export const rangeVol = (t: Tape, i: number, n: number): number => {
  let sum = 0;
  for (let k = i - n + 1; k <= i; k += 1) sum += Math.log(at(t.high, k) / at(t.low, k)) ** 2;
  return 100 * Math.sqrt(sum / n / (4 * Math.LN2));
};
/** Bars since a 1 in a line of 1 and 0, looking at n of them; n when there is none. */
export const since = (v: Values, i: number, n: number): number => {
  for (let k = 0; k < n; k += 1) {
    const x = at(v, i - k);
    if (!Number.isFinite(x)) return NaN;
    if (x === 1) return k;
  }
  return n;
};

/** The average price over n bars, each weighed by what traded in it. Nothing traded gives no answer. */
export const vwap = (t: Tape, i: number, n: number): number => {
  let [money, traded] = [0, 0];
  for (let k = i - n + 1; k <= i; k += 1) {
    const v = at(t.volume, k);
    money += v * ((at(t.high, k) + at(t.low, k) + at(t.close, k)) / 3);
    traded += v;
  }
  return traded === 0 ? NaN : money / traded;
};
/** The share of the money traded over n bars that traded on bars where the typical price rose, 0 to 100. A flat stretch is 50. */
export const moneyFlow = (t: Tape, i: number, n: number): number => {
  const typical = (k: number): number => (at(t.high, k) + at(t.low, k) + at(t.close, k)) / 3;
  let [up, down] = [0, 0];
  for (let k = i - n + 1; k <= i; k += 1) {
    const [now, before] = [typical(k), typical(k - 1)];
    const money = now * at(t.volume, k);
    if (!Number.isFinite(money) || !Number.isFinite(before)) return NaN;
    if (now > before) up += money;
    else if (now < before) down += money;
  }
  return up + down === 0 ? 50 : (100 * up) / (up + down);
};
