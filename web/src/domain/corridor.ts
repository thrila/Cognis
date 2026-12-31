// The corridor: equity between the floor that ends an account and the target that passes it.
// Geometry only, in percent of the drawing, so it can be tested without a browser.

export interface CorridorPoint {
  readonly at: number;
  readonly equity: number;
  /** The day's floor at that moment, when the run has a daily stop. */
  readonly floor?: number;
}

export interface CorridorLine {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

export interface Scale {
  readonly x: (at: number) => number;
  readonly y: (value: number) => number;
}

/** Percent positions: 0,0 is the top left. Values outside the range are held at the edge. */
export function scaleFor(from: number, to: number, low: number, high: number): Scale {
  const clamp = (v: number): number => Math.min(100, Math.max(0, v));
  const w = to > from ? to - from : 1;
  const h = high > low ? high - low : 1;
  return { x: (at) => clamp(((at - from) / w) * 100), y: (v) => clamp(100 - ((v - low) / h) * 100) };
}

const n = (v: number): string => (Math.round(v * 100) / 100).toString();

/** An SVG path through the points. `step`: hold each value until the next, for floors. */
export function pathOf(points: readonly { readonly x: number; readonly y: number }[], step = false): string {
  let d = "";
  let last: { x: number; y: number } | null = null;
  for (const p of points) {
    if (last === null) d = `M${n(p.x)} ${n(p.y)}`;
    else d += step ? `H${n(p.x)}V${n(p.y)}` : `L${n(p.x)} ${n(p.y)}`;
    last = p;
  }
  return d;
}

/**
 * Where each line's label goes, in pixels from the top: beside its line, moved the least it must
 * so that no two labels touch and none leaves the drawing. Keeps the lines' top-to-bottom order.
 */
export function placeLabels(lines: readonly { readonly key: string; readonly y: number }[], height: number, gap: number): Map<string, number> {
  const half = gap / 2;
  const sorted = [...lines].sort((a, b) => a.y - b.y);
  const at = sorted.map((l) => (l.y / 100) * height);
  let floor = half;
  for (const [i, y] of at.entries()) {
    const placed = Math.max(y, floor);
    at[i] = placed;
    floor = placed + gap;
  }
  let ceiling = height - half;
  for (let i = at.length - 1; i >= 0; i -= 1) {
    const placed = Math.min(at[i] ?? 0, ceiling);
    at[i] = placed;
    ceiling = placed - gap;
  }
  return new Map(sorted.map((l, i) => [l.key, at[i] ?? 0]));
}

/** The nearest point to a position across the drawing (0 to 1), for the pointer and arrow keys. */
export function nearest(points: readonly CorridorPoint[], from: number, to: number, share: number): number {
  const at = from + (to - from) * share;
  let best = 0;
  let gap = Number.POSITIVE_INFINITY;
  for (const [i, p] of points.entries()) {
    const d = Math.abs(p.at - at);
    if (d < gap) {
      gap = d;
      best = i;
    }
  }
  return best;
}

/** The times under a drawing, in the reader's own zone unless told: a day is named once, then its times. */
export function timesUnder(from: number, to: number, count: number, timeZone?: string): string[] {
  const zone = timeZone === undefined ? {} : { timeZone };
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...zone });
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", ...zone });
  let last = "";
  return Array.from({ length: count }, (_, i) => {
    const at = from + ((to - from) * i) / Math.max(1, count - 1);
    const named = day.format(at);
    if (named === last) return time.format(at);
    last = named;
    return named;
  });
}
