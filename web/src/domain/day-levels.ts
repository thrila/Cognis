import type { DayLevels } from "../api/schemas.js";
import type { Bar } from "./prices.js";

// What to draw of a day's levels: cut into days, because each starts again at midnight UTC.

const DAY = 86_400_000;

export interface DayPart {
  /** The first and last bars of it that are shown. */
  readonly from: number;
  readonly to: number;
  /** One entry a bar from `from` on; null where the day had no levels yet. */
  readonly bands: readonly ({ readonly mid: number; readonly sigma: number } | null)[];
  /** What the day before ended with. Known all day, so it is drawn over all of it. */
  readonly before: { readonly poc: number; readonly high: number; readonly low: number } | null;
}
export function dayParts(bars: readonly Bar[], d: DayLevels): readonly DayPart[] {
  const parts: DayPart[] = [];
  let from = 0;
  for (let i = 1; i <= bars.length; i += 1) {
    const [a, b] = [bars[i - 1], bars[i]];
    if (a === undefined || (b !== undefined && Math.floor(b[0] / DAY) === Math.floor(a[0] / DAY))) continue;
    const at = Array.from({ length: i - from }, (_, k) => from + k);
    const known = at.find((k) => d.before.poc[k] != null);
    const [poc, high, low] = known === undefined ? [null, null, null] : [d.before.poc[known], d.before.high[known], d.before.low[known]];
    parts.push({
      from,
      to: i - 1,
      bands: at.map((k) => {
        const [mid, sigma] = [d.vwap[k], d.sigma[k]];
        return mid == null || sigma == null ? null : { mid, sigma };
      }),
      before: poc == null || high == null || low == null ? null : { poc, high, low },
    });
    from = i;
  }
  return parts;
}

/** The same numbers as lines, for the box that follows the pointer. */
export const dayRows = (d: DayLevels): readonly { readonly label: string; readonly values: readonly (number | null)[] }[] => [
  { label: "Day VWAP", values: d.vwap },
  { label: "1σ", values: d.sigma },
  { label: "Last POC", values: d.before.poc },
];

/** Marks as they are read and sent: at most ten, one a bar; picking a bar again takes it off. */
export const MOST_MARKS = 10;
export const toggled = (marks: readonly number[], time: number): readonly number[] => (marks.includes(time) ? marks.filter((t) => t !== time) : marks.length >= MOST_MARKS ? marks : [...marks, time].sort((a, b) => a - b));

/** How often it won and lost: the losses first when there were more of them (MN-DL-5). */
export function countWords(t: { readonly times: number; readonly won: number; readonly lost: number; readonly not_ended: number }): string {
  if (t.times === 0) return "It never happened";
  const [won, lost] = [`won ${String(t.won)}`, `lost ${String(t.lost)}`];
  const said = t.lost > t.won ? `${lost}, ${won}` : `${won}, ${lost}`;
  return `${said.slice(0, 1).toUpperCase()}${said.slice(1)}${t.not_ended === 0 ? "" : `, ${String(t.not_ended)} still open`}`;
}
