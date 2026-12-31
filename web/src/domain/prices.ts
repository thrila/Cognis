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

export interface Leg {
  readonly from: readonly [time: number, price: number];
  readonly to: readonly [time: number, price: number];
  readonly good: boolean;
}
/** Each trade as a line from the bar it opened in to the bar it closed in. A trade with either end missing,
    or that opened and closed in one bar, has none. */
export function legsOf(bars: readonly Bar[], deals: readonly { readonly time: number; readonly mark: TradeMark }[]): Leg[] {
  const close = new Map(bars.map((b) => [b[0], b[4]]));
  let open: number | null = null;
  return deals.flatMap(({ time, mark }): Leg[] => {
    const began = open;
    open = mark.kind === "in" ? time : null;
    if (mark.kind === "in" || began === null || began === time) return [];
    const [a, b] = [close.get(began), close.get(time)];
    return a === undefined || b === undefined ? [] : [{ from: [began, a], to: [time, b], good: mark.good === true }];
  });
}

/** Enough decimals to tell neighbouring prices apart. */
export const priceText = (v: number): string => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v >= 1_000 ? 2 : v >= 1 ? 4 : 8 });

/** Every time on a chart is the reader's own: on the axis, under the pointer and in the tip. */
export const barTime = (ms: number): string => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const axisTime = (ms: number, day: boolean): string => new Date(ms).toLocaleString(undefined, day ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit" });
export const pctText = (v: number): string => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`;

export interface Tip {
  readonly time: string;
  /** Name, value, and whether it is good news when that means anything. */
  readonly rows: readonly (readonly [string, string, boolean?])[];
  readonly notes: readonly string[];
}
interface Drawn {
  readonly lines: readonly { readonly label: string; readonly values: readonly (number | null)[] }[];
  readonly deals: readonly { readonly time: number; readonly mark: TradeMark }[];
  readonly spots: readonly number[];
  readonly spotName?: string;
  readonly zones: readonly { readonly from: number; readonly to: number; readonly text: string }[];
  readonly line: boolean;
  readonly format: (v: number) => string;
}
/** Everything the chart knows about one bar, in words. */
export function tipAt(bars: readonly Bar[], i: number, d: Drawn): Tip | null {
  const bar = bars[i];
  if (bar === undefined) return null;
  const [time, open, high, low, close] = bar;
  const before = d.line ? bars[i - 1]?.[4] : open;
  const moved = before === undefined || before === 0 ? null : (close / before - 1) * 100;
  return {
    time: barTime(time),
    rows: [
      ...(d.line ? ([["Now", d.format(close)]] as const) : ([["Open", d.format(open)], ["High", d.format(high)], ["Low", d.format(low)], ["Close", d.format(close)]] as const)),
      ...(moved === null ? [] : [["Change", pctText(moved), moved >= 0] as const]),
      ...d.lines.flatMap((l) => {
        const v = l.values[i] ?? null;
        return v === null ? [] : [[l.label, d.format(v)] as const];
      }),
    ],
    notes: [
      ...d.deals.filter((x) => x.time === time).map(({ mark }) => `${mark.kind === "in" ? "Opened" : "Closed"} ${mark.side}${mark.text === "" ? "" : `, ${mark.text}`}`),
      ...(d.spots.includes(time) ? [`${d.spotName ?? "Signal"} is true`] : []),
      ...d.zones.filter((z) => time >= z.from && time < z.to).map((z) => z.text),
    ],
  };
}

/** Streamed bars kept while a chart is open. */
const MOST_KEPT = 1_000;
/** The streamed bars with one more: a word on the bar being formed replaces it, a new bar is added. */
export function keptBars(bars: readonly Bar[], next: Bar): readonly Bar[] {
  const last = bars.at(-1);
  if (last === undefined || next[0] > last[0]) return [...bars, next].slice(-MOST_KEPT);
  return next[0] === last[0] ? [...bars.slice(0, -1), next] : bars;
}
/** The streamed bars that may be drawn over stored ones: the newest stored bar and later (MN-RT-4). */
export const freshBars = (stored: readonly Bar[], streamed: readonly Bar[]): readonly Bar[] => {
  const last = stored.at(-1);
  return last === undefined ? [] : streamed.filter((b) => b[0] >= last[0]);
};
export function withLive(stored: readonly Bar[], streamed: readonly Bar[]): readonly Bar[] {
  const fresh = freshBars(stored, streamed);
  return fresh.length === 0 ? stored : [...stored.filter((b) => b[0] < (fresh[0]?.[0] ?? 0)), ...fresh];
}

const SPANS = [
  [86_400_000, "d"],
  [3_600_000, "h"],
  [60_000, "m"],
] as const;
/** "+1.24%, +612.00, 1h 10m" between two points of a chart. */
export function measured(a: { readonly time: number; readonly price: number }, b: { readonly time: number; readonly price: number }, format: (v: number) => string): string {
  const by = b.price - a.price;
  let left = Math.abs(b.time - a.time);
  const span = SPANS.flatMap(([ms, unit]) => {
    const n = Math.floor(left / ms);
    left -= n * ms;
    return n === 0 ? [] : [`${String(n)}${unit}`];
  });
  return [...(a.price > 0 ? [pctText((by / a.price) * 100)] : []), `${by < 0 ? "−" : "+"}${format(Math.abs(by))}`, span.length === 0 ? "same bar" : span.join(" ")].join(", ");
}
