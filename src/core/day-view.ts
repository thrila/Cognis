import { BAR_MS, type Candle, type Timeframe } from "../model/venue.js";
import { DAY_MS, dayLines, lastOfDayBefore, profileAt, type Profile } from "./script/day.js";
import { at, tapeOf } from "./script/tape.js";

// The day's levels for a chart: the numbers a strategy file reads at each bar, and no others
// (MN-DL-3). Yesterday's are drawn over today, when they were known, never over yesterday (MN-DL-1).

type Row = readonly (number | null)[];
export interface DayView {
  readonly vwap: Row;
  readonly sigma: Row;
  /** What the day before ended with, at each bar of the day after it. */
  readonly before: { readonly poc: Row; readonly high: Row; readonly low: Row };
  /** Each day's profile, oldest first. The last may be of a day still going on. */
  readonly days: readonly (Profile & { readonly from: number; readonly to: number; readonly done: boolean })[];
}
/** Bars to load before the first one shown, so that its day and the day before are whole. */
export const leadFor = (timeframe: Timeframe): number => (2 * DAY_MS) / BAR_MS[timeframe];
export const hasDays = (timeframe: Timeframe): boolean => timeframe !== "4h";

/** For the bars from `from` on; the ones before only feed them. */
export function dayView(candles: readonly Candle[], timeframe: Timeframe, from: number): DayView {
  const step = BAR_MS[timeframe];
  const tape = tapeOf(candles);
  const d = dayLines(tape, step);
  const shown = Array.from({ length: Math.max(0, candles.length - from) }, (_, k) => from + k);
  const known = (v: number): number | null => (Number.isFinite(v) ? v : null);
  const last = shown.map((i) => lastOfDayBefore(tape, i, step));
  // Indexed by where yesterday ended; at() of -1 is no number.
  const before = (v: Float64Array): Row => last.map((i) => known(at(v, i)));
  const ends = shown.filter((i) => i === candles.length - 1 || Math.floor(at(tape.time, i) / DAY_MS) !== Math.floor(at(tape.time, i + 1) / DAY_MS));
  return {
    vwap: shown.map((i) => known(at(d.vwap, i))),
    sigma: shown.map((i) => known(at(d.sigma, i))),
    before: { poc: before(d.poc), high: before(d.high), low: before(d.low) },
    days: ends.flatMap((end) => {
      // A bar that has only just opened may have no volume yet: today then stands as of the bar before it.
      const before = end - 1;
      const opening = end === candles.length - 1 && !Number.isFinite(at(d.poc, end)) && before >= from && Math.floor(at(tape.time, before) / DAY_MS) === Math.floor(at(tape.time, end) / DAY_MS);
      const i = opening ? before : end;
      const p = profileAt(tape, i, step);
      const day = Math.floor(at(tape.time, i) / DAY_MS) * DAY_MS;
      const to = at(tape.time, i) + step;
      return p === null ? [] : [{ ...p, from: day, to, done: to === day + DAY_MS }];
    }),
  };
}
