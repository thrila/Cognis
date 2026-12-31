import { at, type Tape, type Values } from "./tape.js";

// The levels of a UTC day (SPEC.md "Day levels"): its volume-weighed price with bands, and a profile
// of the half hours each price traded in. Each bar's value comes from the bars since midnight up to
// it and no later (MN-DL-1), and a day with a bar or a volume missing gives none from there on
// (MN-DL-2). The chart draws these very lines (MN-DL-3).

export const DAY_MS = 86_400_000;
const HALF_HOUR = 1_800_000;
const UNIT = 100_000_000;
/** The share of a day's half hours its value area holds. */
const VALUE_SHARE = 0.7;
/** A bar across more rows than this is a broken price, not a day to profile. */
const MAX_ROWS = 4_000;
const STEPS = [1, 2.5, 5, 10] as const;

export interface DayLines {
  /** Bars in a day. */
  readonly bars: number;
  readonly vwap: Values;
  readonly sigma: Values;
  readonly poc: Values;
  readonly high: Values;
  readonly low: Values;
}
export interface Profile {
  /** How wide a row is, in price. */
  readonly row: number;
  /** The low edge of each row that traded, and in how many half hours. Lowest first. */
  readonly rows: readonly (readonly [number, number])[];
  readonly poc: number;
  readonly high: number;
  readonly low: number;
}

/** 0.05% of a price, to the nearest 1, 2.5 or 5 times a power of ten. In 1e-8, and at least 1 of them. */
export function rowOf(price: number): number {
  const wanted = price * UNIT * 0.0005;
  if (!(wanted > 1)) return 1;
  const ten = 10 ** Math.floor(Math.log10(wanted));
  const off = (s: number): number => Math.abs(Math.log((s * ten) / wanted));
  const step = STEPS.reduce((best, s) => (off(s) < off(best) ? s : best));
  return Math.max(1, Math.round(step * ten));
}

/** The half hours each row has traded in, built bar by bar. Prices are whole numbers of 1e-8, so none lands in the wrong row. */
class Rows {
  private readonly marks = new Map<number, number>();
  private readonly seen = new Map<number, number>();
  private total = 0;
  private least = Infinity;
  private most = -Infinity;
  constructor(private readonly row: number) {}
  /** False when the bar cannot be placed. */
  add(time: number, low: number, high: number): boolean {
    const [a, b] = [Math.round(low * UNIT), Math.round(high * UNIT)];
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a <= 0 || b < a) return false;
    const [from, to] = [(a - (a % this.row)) / this.row, (b - (b % this.row)) / this.row];
    if (Math.max(to, this.most) - Math.min(from, this.least) >= MAX_ROWS) return false;
    const half = Math.floor(time / HALF_HOUR);
    for (let r = from; r <= to; r += 1) {
      if (this.seen.get(r) === half) continue;
      this.seen.set(r, half);
      this.marks.set(r, this.count(r) + 1);
      this.total += 1;
    }
    this.least = Math.min(this.least, from);
    this.most = Math.max(this.most, to);
    return true;
  }
  private count(r: number): number {
    return this.marks.get(r) ?? 0;
  }
  /** The busiest row, the one nearest the middle when several are; then out from it, two rows at a time, to the busier side. */
  levels(): Pick<Profile, "poc" | "high" | "low"> {
    const mid = (this.least + this.most) / 2;
    let poc = this.least;
    for (let r = this.least; r <= this.most; r += 1) {
      const more = this.count(r) - this.count(poc);
      if (more > 0 || (more === 0 && Math.abs(r - mid) < Math.abs(poc - mid))) poc = r;
    }
    let [low, high, held] = [poc, poc, this.count(poc)];
    while (held < this.total * VALUE_SHARE) {
      const up = high < this.most ? this.count(high + 1) + this.count(high + 2) : -1;
      const down = low > this.least ? this.count(low - 1) + this.count(low - 2) : -1;
      if (up >= down) {
        held += up;
        high = Math.min(this.most, high + 2);
      } else {
        held += down;
        low = Math.max(this.least, low - 2);
      }
    }
    return { poc: this.price(poc + 0.5), high: this.price(high + 1), low: this.price(low) };
  }
  read(): Profile {
    const rows = Array.from({ length: this.most - this.least + 1 }, (_, k): [number, number] => [this.price(this.least + k), this.count(this.least + k)]);
    return { row: this.row / UNIT, rows: rows.filter(([, n]) => n > 0), ...this.levels() };
  }
  private price(r: number): number {
    return (r * this.row) / UNIT;
  }
}

const startOf = (time: number): number => time - (time % DAY_MS);

function work(t: Tape, step: number): DayLines {
  const line = (): Values => new Float64Array(t.length).fill(NaN);
  const out = { bars: DAY_MS / step, vwap: line(), sigma: line(), poc: line(), high: line(), low: line() };
  let rows: Rows | null = null;
  let [next, traded, mean, spread] = [NaN, 0, 0, 0];
  for (let i = 0; i < t.length; i += 1) {
    const time = at(t.time, i);
    if (time % DAY_MS === 0) {
      rows = new Rows(rowOf(at(t.open, i)));
      [next, traded, mean, spread] = [time, 0, 0, 0];
    }
    const [low, high, volume] = [at(t.low, i), at(t.high, i), at(t.volume, i)];
    // From a bar that is missing, or cannot be read, the day says nothing more.
    if (rows === null || time !== next || !Number.isFinite(volume) || !rows.add(time, low, high)) {
      rows = null;
      continue;
    }
    next += step;
    const typical = (high + low + at(t.close, i)) / 3;
    traded += volume;
    if (volume > 0) {
      const off = typical - mean;
      mean += (volume / traded) * off;
      spread += volume * off * (typical - mean);
    }
    // Nothing traded yet: no price to weigh.
    if (traded === 0) continue;
    const p = rows.levels();
    out.vwap[i] = mean;
    out.sigma[i] = Math.sqrt(Math.max(0, spread / traded));
    out.poc[i] = p.poc;
    out.high[i] = p.high;
    out.low[i] = p.low;
  }
  return out;
}

const kept = new WeakMap<Tape, Map<number, DayLines>>();
/** The day's lines for bars of `step` ms, worked out once a tape. */
export function dayLines(t: Tape, step: number): DayLines {
  const mine = kept.get(t) ?? new Map<number, DayLines>();
  kept.set(t, mine);
  const made = mine.get(step) ?? work(t, step);
  mine.set(step, made);
  return made;
}

/** Where the bar that opened at `time` is, or -1. */
function barAt(t: Tape, time: number): number {
  let [low, high] = [0, t.length - 1];
  while (low <= high) {
    const mid = (low + high) >> 1;
    const seen = at(t.time, mid);
    if (seen === time) return mid;
    if (seen < time) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}
const firstBar = (t: Tape, time: number): number => barAt(t, startOf(time));

/** The last bar of the day before bar i, when every bar of that day is there; otherwise -1. */
export function lastOfDayBefore(t: Tape, i: number, step: number): number {
  const today = startOf(at(t.time, i));
  const last = barAt(t, today - step);
  return last >= 0 && at(t.time, last - DAY_MS / step + 1) === today - DAY_MS ? last : -1;
}

/**
 * The most-traded price of the last n days that no bar has touched since its day ended: the one
 * nearest the close. Nothing when none is left, or when a bar since then is missing: what is not
 * known to be untouched is not called untouched.
 */
export function nakedPoc(t: Tape, n: number, step: number): (i: number) => number {
  const lines = dayLines(t, step);
  const perDay = DAY_MS / step;
  let [day, open, done]: [number, { readonly poc: number }[] | null, number] = [NaN, null, -1];
  return (i) => {
    const time = at(t.time, i);
    const today = startOf(time);
    if (day !== today || i < done) {
      // The n days before, whole and each with a level, then today's bars as they come.
      day = today;
      const first = firstBar(t, time);
      done = first - 1;
      open = first < n * perDay || at(t.time, first - n * perDay) !== today - n * DAY_MS ? null : [];
      for (let d = n; d >= 1 && open !== null; d -= 1) {
        const last = first - (d - 1) * perDay - 1;
        const poc = at(lines.poc, last);
        open = Number.isFinite(poc) ? [...open.filter((l) => !touched(t, l.poc, last - perDay + 1, last)), { poc }] : null;
      }
    }
    if (open === null) return NaN;
    open = open.filter((l) => !touched(t, l.poc, done + 1, i));
    done = i;
    // Its own day may have a hole too.
    if (i - firstBar(t, time) !== (time - today) / step) return NaN;
    const close = at(t.close, i);
    // The newer of two as near.
    return open.reduce((best, l) => (Math.abs(l.poc - close) <= Math.abs(best - close) || Number.isNaN(best) ? l.poc : best), NaN);
  };
}
const touched = (t: Tape, price: number, from: number, to: number): boolean => {
  for (let k = from; k <= to; k += 1) if (at(t.low, k) <= price && at(t.high, k) >= price) return true;
  return false;
};

/** One day's profile as it stood at bar i, for drawing. Null where the day has no levels. */
export function profileAt(t: Tape, i: number, step: number): Profile | null {
  if (!Number.isFinite(at(dayLines(t, step).poc, i))) return null;
  const first = firstBar(t, at(t.time, i));
  const rows = new Rows(rowOf(at(t.open, first)));
  for (let k = first; k <= i; k += 1) rows.add(at(t.time, k), at(t.low, k), at(t.high, k));
  return rows.read();
}
