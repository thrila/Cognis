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
