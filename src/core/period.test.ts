import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BAR_MS, TIMEFRAMES, type Candle } from "../model/venue.js";
import { beforeSeal } from "./proof.js";
import { MIN_PERIOD_BARS, within } from "./period.js";

const bars = (times: readonly number[]): Candle[] => times.map((time) => ({ time, open: 1n, high: 1n, low: 1n, close: 1n }));
const H = BAR_MS["1h"];

describe("the bars a test runs on", () => {
  it("cuts at both ends, by date or by number of bars", () => {
    const m = [{ candles: bars([0, 1, 2, 3, 4, 5].map((n) => n * H)) }];
    const cut = (p: Parameters<typeof within>[1]) => {
      const s = within(m, p, "1h");
      return [s.from / H, s.bars, (s.markets[0]?.candles.at(-1)?.time ?? -1) / H];
    };
    expect(cut(undefined)).toEqual([0, 6, 5]);
    // A bar that opens at the end, or closes after it, is not read.
    expect(cut({ from: 2 * H, to: 5 * H })).toEqual([2, 3, 4]);
    expect(cut({ from: 2 * H + 1, to: 5 * H - 1 })).toEqual([3, 1, 3]);
    expect(cut({ bars: 2 })).toEqual([4, 2, 5]);
    expect(cut({ bars: 3, to: 4 * H })).toEqual([1, 3, 3]);
    expect(cut({ bars: 99 })).toEqual([0, 6, 5]);
    expect(cut({ from: 99 * H })).toEqual([Infinity, 0, 5]);
    expect(within([{ candles: bars([]) }], undefined, "1h")).toMatchObject({ bars: 0, from: Infinity });
    expect(MIN_PERIOD_BARS).toBe(50);
  });
  // Invariant: whatever is asked for, nothing comes back that was not there before the seal, every bar closes
  // by the end asked for, and only whole bars at the end are taken away.
  it("MN-PE-1: never reaches a sealed bar", () => {
    const moment = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
    const near = fc.integer({ min: 0, max: 400 });
    fc.assert(
      fc.property(fc.constantFrom(...TIMEFRAMES), fc.array(fc.uniqueArray(fc.integer({ min: 0, max: 300 }), { minLength: 1, maxLength: 80 }), { minLength: 1, maxLength: 3 }), fc.option(fc.oneof(moment, near.map((n) => n * H)), { nil: undefined }), fc.option(fc.oneof(moment, near.map((n) => n * H)), { nil: undefined }), fc.option(fc.integer({ min: 1, max: 3_000 }), { nil: undefined }), (tf, each, from, to, count) => {
        const markets = each.map((ns) => ({ candles: bars([...ns].sort((a, b) => a - b).map((n) => n * BAR_MS[tf])) }));
        const open = beforeSeal(markets);
        const span = within(open, { from, to, bars: count }, tf);
        const traded = new Set<number>();
        span.markets.forEach((m, k) => {
          expect(m.candles).toEqual(open[k]?.candles.slice(0, m.candles.length));
          for (const c of m.candles) {
            if (to !== undefined) expect(c.time + BAR_MS[tf]).toBeLessThanOrEqual(to);
            if (c.time >= span.from) traded.add(c.time);
          }
          const next = open[k]?.candles[m.candles.length];
          if (next !== undefined) expect(next.time + BAR_MS[tf]).toBeGreaterThan(to ?? Infinity);
        });
        expect(traded.size).toBe(span.bars);
        if (count !== undefined) expect(span.bars).toBeLessThanOrEqual(count);
        else if (from !== undefined && span.bars > 0) expect(span.from).toBeGreaterThanOrEqual(from);
      }),
      { numRuns: 400 },
    );
  });
});
