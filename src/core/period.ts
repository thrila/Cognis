import { timeline, type Market } from "./backtest.js";
import { BAR_MS, type Timeframe } from "../model/venue.js";

// Which bars a test trades on (SPEC.md "Which bars a test runs on"). Given bars that already stop
// before the seal, it can only take away from them (MN-PE-1). Pure.

/** A period with fewer bars than this says nothing. */
export const MIN_PERIOD_BARS = 50;

export interface Period {
  /** The first moment a bar may open, UTC ms. */
  readonly from?: number | undefined;
  /** The last moment a bar may close. */
  readonly to?: number | undefined;
  /** Instead of `from`: this many bars, ending where the period does. */
  readonly bars?: number | undefined;
}
export interface Span<M> {
  /** Every bar up to the end of the period: those before `from` only feed the indicators. */
  readonly markets: M[];
  readonly from: number;
  /** How many bars it trades on. */
  readonly bars: number;
}

export function within<M extends Pick<Market, "candles">>(markets: readonly M[], period: Period | undefined, timeframe: Timeframe): Span<M> {
  const end = period?.to === undefined ? Infinity : period.to - BAR_MS[timeframe];
  const kept = markets.map((m) => (end === Infinity ? m : { ...m, candles: m.candles.filter((c) => c.time <= end) }));
  const times = timeline(kept);
  const start = period?.bars !== undefined ? Math.max(0, times.length - period.bars) : times.findIndex((t) => t >= (period?.from ?? -Infinity));
  const from = start < 0 ? undefined : times[start];
  return from === undefined ? { markets: kept, from: Infinity, bars: 0 } : { markets: kept, from, bars: times.length - start };
}
