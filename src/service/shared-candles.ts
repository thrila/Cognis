import { BAR_MS, type Candle, type Timeframe } from "../model/venue.js";
import type { Clock } from "../platform/clock.js";
import { VenueError } from "../platform/garuda.js";
import type { CandleSource } from "./market-store.js";

/** How long one answer serves everyone who asks for the same bars. */
export const SHARE_MS = 20_000;
/** How old an answer may get when Garuda fails or the ceiling is reached. */
export const STALE_MS = 120_000;
const MAX_KEPT = 200;

/**
 * Garuda's newest bars, shared by the people one server instance serves (MN-ST-6). Each chart and
 * backtest needs the bars since the last stored page; without this, every visitor costs a request
 * of the thirty a minute that the running deployments also live on.
 *
 * An answer is filed under the exact bars asked for, so once a bar closes, the next question is a
 * new one: a bar that was still forming is never passed off as closed.
 */
export function sharedCandles(venue: CandleSource, clock: Clock, spare: () => boolean): CandleSource {
  const kept = new Map<string, { at: number; candles: Candle[] }>();
  return {
    async candles(symbol: string, timeframe: Timeframe, from: number, to: number): Promise<Candle[]> {
      const bar = BAR_MS[timeframe];
      const key = `${symbol} ${timeframe} ${String(Math.ceil(from / bar))} ${String(Math.ceil(to / bar))}`;
      const now = clock.now();
      const hit = kept.get(key);
      if (hit !== undefined && now - hit.at < SHARE_MS) return hit.candles;
      const old = hit !== undefined && now - hit.at < STALE_MS ? hit.candles : null;
      if (!spare()) {
        if (old !== null) return old;
        throw new VenueError(429, "many people are asking for prices; try again in a minute");
      }
      try {
        const candles = await venue.candles(symbol, timeframe, from, to);
        for (const [k, v] of kept) if (now - v.at >= STALE_MS) kept.delete(k);
        const first = kept.size >= MAX_KEPT ? kept.keys().next().value : undefined;
        if (first !== undefined) kept.delete(first);
        kept.set(key, { at: now, candles });
        return candles;
      } catch (e) {
        if (old !== null) return old;
        throw e;
      }
    },
  };
}
