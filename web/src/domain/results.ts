// What a backtest's account did, told three ways: how far below its best it was, what each day made
// and what each trade made. Pure.

export interface Point {
  readonly at: number;
  readonly equity: number;
}
export interface Column {
  readonly at: number;
  readonly value: number;
}
const DAY = 86_400_000;

/** At every point, how far the account was below the most it had ever been, in percent (0 or less). */
export function underwater(points: readonly Point[]): Column[] {
  let best = -Infinity;
  return points.map((p) => {
    best = Math.max(best, p.equity);
    return { at: p.at, value: best > 0 ? ((p.equity - best) / best) * 100 : 0 };
  });
}

/** What each UTC day made, days with nothing in between included. The days add up to the whole. */
export function byDay(points: readonly Point[]): Column[] {
  const first = points[0];
  if (first === undefined) return [];
  const out: { at: number; value: number }[] = [];
  let was = first.equity;
  for (const p of points) {
    const day = Math.floor(p.at / DAY) * DAY;
    for (let next = (out.at(-1)?.at ?? day - DAY) + DAY; next <= day; next += DAY) out.push({ at: next, value: 0 });
    const last = out.at(-1);
    if (last !== undefined) last.value += p.equity - was;
    was = p.equity;
  }
  return out;
}

/** The largest and smallest, and the middle one, of what is not zero. */
export function spread(columns: readonly Column[]): { readonly best: number; readonly worst: number; readonly up: number; readonly down: number } {
  const v = columns.map((c) => c.value);
  return { best: Math.max(0, ...v), worst: Math.min(0, ...v), up: v.filter((x) => x > 0).length, down: v.filter((x) => x < 0).length };
}

/** Where a value sits in its own range, 0 to 1. */
export const within = (value: number, min: number, max: number): number => (max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0.5);

export interface Step extends Column {
  /** The running total before it and after it. */
  readonly from: number;
  readonly to: number;
}
/** Each value standing on the ones before it, so the last one ends at the whole. */
export function stairs(columns: readonly Column[]): Step[] {
  let total = 0;
  return columns.map((c) => {
    const from = total;
    total += c.value;
    return { ...c, from, to: total };
  });
}

/** What the trades came to, in a sentence: what won, what lost, and whether it was enough. */
export function saysTrades(each: readonly Column[], money: (v: number) => string): string {
  const s = spread(each);
  const [won, lost] = [each.reduce((n, c) => n + Math.max(0, c.value), 0), each.reduce((n, c) => n - Math.min(0, c.value), 0)];
  const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
  if (s.up + s.down === 0) return "No trade made or lost anything.";
  if (s.down === 0) return `${count(s.up, "win", "wins")} made ${money(won)}, with no loss.`;
  if (s.up === 0) return `${count(s.down, "loss", "losses")} cost ${money(lost)}, with no win.`;
  return `${count(s.up, "win", "wins")} made ${money(won)}. ${count(s.down, "loss", "losses")} cost ${money(lost)}.`;
}

/** Days in weeks of seven, Monday first, with null before the first day and after the last. */
export function weeks(days: readonly Column[]): (Column | null)[][] {
  const first = days[0];
  if (first === undefined) return [];
  // 1 January 1970 was a Thursday, the fourth day of its week.
  const lead = (((Math.floor(first.at / DAY) + 3) % 7) + 7) % 7;
  const all = [...Array.from({ length: lead }, () => null), ...days];
  return Array.from({ length: Math.ceil(all.length / 7) }, (_, w) => Array.from({ length: 7 }, (_d, d) => all[w * 7 + d] ?? null));
}
