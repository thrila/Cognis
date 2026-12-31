import { z } from "zod";
import { atr, at, ema, highest, lowest, rsi, stdev, mean, type Tape } from "./script/tape.js";
import { BAR_MS, type Timeframe } from "../model/venue.js";

// Market patterns on closed bars, and how sure one is (SPEC.md "Market pattern alerts"). Pure.
// A pattern is an edge: it holds on the bar where it becomes true, not on every bar it stays true.

const length = (or: number, min = 5, max = 200) => z.number().int().min(min).max(max).default(or);
const UpDown = z.enum(["up", "down"]).default("up");

export const Pattern = z.discriminatedUnion("kind", [
  /** The close leaves the range of the last `length` bars. */
  z.strictObject({ kind: z.literal("breakout"), side: UpDown, length: length(20) }),
  /** The fast average crosses the slow one. */
  z.strictObject({ kind: z.literal("trend_cross"), side: UpDown, fast: length(20, 3, 60), slow: length(50, 5, 150) }).refine((p) => p.fast < p.slow, { path: ["fast"], message: "the fast average must be shorter than the slow one" }),
  /** One bar moves `size` times its usual range. */
  z.strictObject({ kind: z.literal("big_move"), side: z.enum(["up", "down", "either"]).default("either"), size: z.number().min(1).max(20).default(2.5) }),
  /** Price is the calmest it has been in `length` bars. */
  z.strictObject({ kind: z.literal("squeeze"), length: length(100, 30, 200) }),
  /** RSI(14) passes `level` (up: stretched high) or 100 less it (down: stretched low). */
  z.strictObject({ kind: z.literal("stretched"), side: UpDown, level: z.number().min(55).max(95).default(70) }),
  /** A bar whose body covers the whole body of the one before, the other way. */
  z.strictObject({ kind: z.literal("engulfing"), side: UpDown }),
  /** The close crosses a price. */
  z.strictObject({ kind: z.literal("price"), side: UpDown, level: z.number().positive().max(1e9) }),
]);
export type Pattern = z.output<typeof Pattern>;

const ATR_BARS = 14;
const RSI_BARS = 14;
const SQUEEZE_BARS = 20;

/** Bars before the one judged that a pattern reads. */
export function needOf(p: Pattern): number {
  switch (p.kind) {
    case "breakout":
      return p.length + 2;
    case "trend_cross":
      return p.slow * 3 + 1;
    case "big_move":
      return ATR_BARS + 2;
    case "squeeze":
      return p.length + SQUEEZE_BARS + 1;
    case "stretched":
      return RSI_BARS + 2;
    case "engulfing":
      return 2;
    case "price":
      return 1;
  }
}

/** How wide the last bars are for their price. */
const widthLine = (t: Tape) => t.line(`pattern width ${String(SQUEEZE_BARS)}`, () => (i) => (i < SQUEEZE_BARS - 1 ? NaN : stdev(t.close, i, SQUEEZE_BARS) / mean(t.close, i, SQUEEZE_BARS)));
const averageLine = (t: Tape, n: number) => t.line(`pattern ema ${String(n)}`, () => (i) => (i < n * 3 - 1 ? NaN : ema(t.close, i, n)));

/** Whether the pattern's state holds at bar i. A value that does not exist holds nothing. */
function holds(p: Pattern, t: Tape, i: number): boolean {
  const close = at(t.close, i);
  switch (p.kind) {
    case "breakout":
      return p.side === "up" ? close > highest(t.high, i - 1, p.length) : close < lowest(t.low, i - 1, p.length);
    case "trend_cross": {
      const [fast, slow] = [at(averageLine(t, p.fast), i), at(averageLine(t, p.slow), i)];
      return p.side === "up" ? fast > slow : fast < slow;
    }
    case "big_move": {
      const move = close - at(t.close, i - 1);
      // Against the bars before it: its own range would hide how unusual it is.
      const usual = atr(t, i - 1, ATR_BARS);
      if (!(usual > 0) || Math.abs(move) < p.size * usual) return false;
      return p.side === "either" || (p.side === "up" ? move > 0 : move < 0);
    }
    case "squeeze": {
      const line = widthLine(t);
      return at(line, i) > 0 && at(line, i) < lowest(line, i - 1, p.length - 1);
    }
    case "stretched": {
      const r = rsi(t.close, i, RSI_BARS);
      return p.side === "up" ? r >= p.level : r <= 100 - p.level;
    }
    case "engulfing": {
      const [o, c, po, pc] = [at(t.open, i), close, at(t.open, i - 1), at(t.close, i - 1)];
      return p.side === "up" ? pc < po && c > o && c >= po && o <= pc : pc > po && c < o && c <= po && o >= pc;
    }
    case "price":
      return p.side === "up" ? close >= p.level : close <= p.level;
  }
}

/** The pattern becomes true at bar i. */
export const hits = (p: Pattern, t: Tape, i: number): boolean => i >= needOf(p) && i < t.length && holds(p, t, i) && !holds(p, t, i - 1);

const num = (v: number): string => String(Number(v.toPrecision(6)));
export function wordsOf(p: Pattern): string {
  switch (p.kind) {
    case "breakout":
      return p.side === "up" ? `closed above its ${String(p.length)}-bar high` : `closed below its ${String(p.length)}-bar low`;
    case "trend_cross":
      return `${String(p.fast)}-bar average crossed ${p.side === "up" ? "above" : "below"} the ${String(p.slow)}-bar one`;
    case "big_move":
      return `${p.side === "either" ? "moved" : p.side === "up" ? "rose" : "fell"} ${num(p.size)} times its usual range in one bar`;
    case "squeeze":
      return `is the calmest it has been in ${String(p.length)} bars`;
    case "stretched":
      return p.side === "up" ? `RSI rose past ${num(p.level)}` : `RSI fell past ${num(100 - p.level)}`;
    case "engulfing":
      return p.side === "up" ? "made a rising bar that covers the one before" : "made a falling bar that covers the one before";
    case "price":
      return `closed ${p.side === "up" ? "at or above" : "at or below"} ${num(p.level)}`;
  }
}

/** What would count as the pattern working: price going on up or down, or moving more than usual either way. */
export type Aim = "up" | "down" | "far";
export function aimOf(p: Pattern): Aim {
  if (p.kind === "squeeze") return "far";
  if (p.side === "either") return "far";
  // A stretched price is watched for the turn back.
  if (p.kind === "stretched") return p.side === "up" ? "down" : "up";
  return p.side;
}

export const MIN_TIMES = 20;
/** Differences closer to usual than this many standard errors are what luck alone gives. */
export const SURE_Z = 2;
export const AFTER_BARS = 12;
export type Verdict = "too_few" | "usual" | "better" | "worse";
export interface Assurance {
  /** Times it came up, counting none that overlap an earlier one's outcome. */
  readonly times: number;
  /** Of those, how often price then did what the pattern aims at. */
  readonly worked: number;
  /** How often price does that from any bar. */
  readonly usual: number;
  /** The share that worked, and the range it is likely to be in (Wilson, 95%). */
  readonly share: number | null;
  readonly low: number | null;
  readonly high: number | null;
  readonly z: number | null;
  readonly verdict: Verdict;
  /** Average move after it, percent. */
  readonly move: number | null;
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? NaN : s.length % 2 === 1 ? (s[m] ?? NaN) : ((s[m - 1] ?? NaN) + (s[m] ?? NaN)) / 2;
};

/** How the pattern did over these bars. The caller leaves out the sealed ones (MN-AL-4). */
export function assure(p: Pattern, t: Tape, after = AFTER_BARS): Assurance & { readonly at: readonly number[] } {
  const need = needOf(p);
  const moveAt = (i: number): number => (at(t.close, i + after) / at(t.close, i) - 1) * 100;
  const all: number[] = [];
  for (let i = need; i + after < t.length; i += 1) all.push(moveAt(i));
  const aim = aimOf(p);
  const typical = aim === "far" ? median(all.map(Math.abs)) : 0;
  const did = (m: number): boolean => (aim === "far" ? Math.abs(m) > typical : aim === "up" ? m > 0 : m < 0);
  const found: number[] = [];
  let free = need;
  let worked = 0;
  let sum = 0;
  let times = 0;
  for (let i = need; i < t.length; i += 1) {
    if (!hits(p, t, i)) continue;
    found.push(i);
    if (i < free || i + after >= t.length) continue;
    const m = moveAt(i);
    times += 1;
    sum += m;
    if (did(m)) worked += 1;
    free = i + after;
  }
  const usual = all.length === 0 ? 0 : all.filter(did).length / all.length;
  if (times === 0) return { times, worked, usual, share: null, low: null, high: null, z: null, verdict: "too_few", move: null, at: found };
  const share = worked / times;
  const zz = 1.96 ** 2;
  const mid = (share + zz / (2 * times)) / (1 + zz / times);
  const half = (1.96 * Math.sqrt((share * (1 - share)) / times + zz / (4 * times * times))) / (1 + zz / times);
  const err = Math.sqrt((usual * (1 - usual)) / times);
  const z = err === 0 ? 0 : (share - usual) / err;
  const verdict: Verdict = times < MIN_TIMES ? "too_few" : z >= SURE_Z ? "better" : z <= -SURE_Z ? "worse" : "usual";
  return { times, worked, usual, share, low: Math.max(0, Math.min(share, mid - half)), high: Math.min(1, Math.max(share, mid + half)), z, verdict, move: sum / times, at: found };
}

export const VERDICT_WORDS: Readonly<Record<Verdict, string>> = { too_few: "too few to say", usual: "no better than usual", better: "better than usual", worse: "worse than usual" };

/** When the newest bar that has closed by `now` opened. */
export const lastClosed = (now: number, tf: Timeframe): number => Math.floor(now / BAR_MS[tf]) * BAR_MS[tf] - BAR_MS[tf];
/** Bars looked back at after a gap. */
export const CATCH_UP = 12;

/**
 * The bar to tell of, if any: the newest hit among closed bars after `checked`, no further back
 * than CATCH_UP bars (MN-AL-1). `quietUntil` is the first bar the cooldown lets through.
 */
export function toTell(p: Pattern, t: Tape, checked: number, quietUntil: number, now: number, tf: Timeframe): number | null {
  const end = lastClosed(now, tf);
  const start = Math.max(checked + BAR_MS[tf], quietUntil, end - (CATCH_UP - 1) * BAR_MS[tf]);
  for (let i = t.length - 1; i >= 0; i -= 1) {
    const time = at(t.time, i);
    if (time < start) return null;
    if (time <= end && hits(p, t, i)) return i;
  }
  return null;
}
