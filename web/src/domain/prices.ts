// Bars and trade marks for a price chart. Pure: which bar each trade belongs to, and how many
// bars a span needs.

/** [time ms, open, high, low, close]. */
export type Bar = readonly [number, number, number, number, number];
export interface TradeMark {
  readonly at: number;
  readonly kind: "in" | "out";
  readonly side: "long" | "short";
  /** What to print beside it, such as "+$42". */
  readonly text: string;
  readonly good?: boolean;
}

const BAR_MS: Readonly<Record<string, number>> = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000 };
export const barMs = (timeframe: string): number => BAR_MS[timeframe] ?? 3_600_000;

/** Bars to ask for to cover a span, within what the API serves. */
export const barsFor = (from: number, to: number, timeframe: string): number => Math.min(1_000, Math.max(10, Math.ceil((to - from) / barMs(timeframe))));

/** Each mark on the bar it happened in. Marks before the first bar are left out. */
export function placeMarks(bars: readonly Bar[], marks: readonly TradeMark[]): { readonly time: number; readonly mark: TradeMark }[] {
  return [...marks]
    .sort((a, b) => a.at - b.at)
    .flatMap((mark) => {
      let low = 0;
      let high = bars.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if ((bars[mid]?.[0] ?? Infinity) <= mark.at) low = mid + 1;
        else high = mid;
      }
      const bar = bars[low - 1];
      return bar === undefined ? [] : [{ time: bar[0], mark }];
    });
}

/** Enough decimals to tell neighbouring prices apart. */
export const priceText = (v: number): string => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v >= 1_000 ? 2 : v >= 1 ? 4 : 8 });
