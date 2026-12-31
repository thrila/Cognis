import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { keptBars, type Bar } from "../domain/prices.js";
import { live, type LiveStat } from "../platform/live.js";

// Streamed prices for the screen, and only for it (MN-LP-1).

export const useLive = (): boolean => useSyncExternalStore(live.onLive, live.isLive, () => false);

const NO_BARS: readonly Bar[] = [];
/** The bars that formed since this chart opened, the newest still forming. */
export function useLiveBars(symbol: string, timeframe: string, on: boolean): readonly Bar[] {
  const key = `${symbol} ${timeframe}`;
  const [at, setAt] = useState<{ readonly key: string; readonly bars: readonly Bar[] }>({ key, bars: NO_BARS });
  useEffect(() => {
    if (!on) return;
    const off = live.bars(symbol, timeframe, ([t, o, h, l, c]) => setAt((was) => ({ key, bars: keptBars(was.key === key ? was.bars : NO_BARS, [t, o, h, l, c]) })));
    // A bar that was cut off half formed must not be drawn over the whole one, once that is stored.
    const quiet = live.onLive(() => (live.isLive() ? undefined : setAt({ key, bars: NO_BARS })));
    return () => {
      off();
      quiet();
    };
  }, [key, symbol, timeframe, on]);
  return on && at.key === key ? at.bars : NO_BARS;
}

const NO_STATS: ReadonlyMap<string, LiveStat> = new Map();
/** Every perp's price, day and funding, as they change. */
export function useLiveStats(on: boolean): ReadonlyMap<string, LiveStat> {
  const [stats, setStats] = useState(NO_STATS);
  const hear = useCallback((m: ReadonlyMap<string, LiveStat>) => setStats((was) => new Map([...was, ...m])), []);
  useEffect(() => (on ? live.stats(hear) : undefined), [on, hear]);
  return stats;
}
