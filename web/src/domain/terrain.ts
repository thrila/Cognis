// The landscape of a strategy's neighbours: one ridge per value of one variable, the other along it,
// height is the return. Geometry only, so it can be tested without a browser (SPEC.md MN-WEB-6).

/** One tested pair of values. */
export interface Spot {
  readonly down: number;
  readonly along: number;
}
export interface Tried extends Spot {
  /** Return, in percent of the start. */
  readonly value: number;
}
export interface Grid<T extends Tried> {
  /** Smallest first. The largest is nearest the viewer. */
  readonly rows: readonly number[];
  readonly cols: readonly number[];
  /** By row, then column. Null: not tested yet. */
  readonly cells: readonly (readonly (T | null)[])[];
  readonly low: number;
  readonly high: number;
}

const ascending = (a: number, b: number): number => a - b;
/** `plan`: the pairs that will be tested, so the ground is there before the results are. */
export function gridOf<T extends Tried>(tried: readonly T[], plan: readonly Spot[] = []): Grid<T> {
  const rows = [...new Set([...tried, ...plan].map((t) => t.down))].sort(ascending);
  const cols = [...new Set([...tried, ...plan].map((t) => t.along))].sort(ascending);
  const at = new Map(tried.map((t) => [`${String(t.down)} ${String(t.along)}`, t]));
  const values = tried.map((t) => t.value);
  return { rows, cols, cells: rows.map((s) => cols.map((t) => at.get(`${String(s)} ${String(t)}`) ?? null)), low: Math.min(0, ...values), high: Math.max(0, ...values) };
}

/** `steps` samples from each value to the next, eased. Never above the higher or below the lower. */
export function eased(values: readonly number[], steps: number): number[] {
  const out: number[] = [];
  for (const [i, v] of values.entries()) {
    out.push(v);
    const next = values[i + 1];
    if (next === undefined) break;
    for (let k = 1; k < steps; k += 1) {
      const t = k / steps;
      const held = v + (next - v) * t * t * (3 - 2 * t);
      out.push(Math.min(Math.max(v, next), Math.max(Math.min(v, next), held)));
    }
  }
  return out;
}

export interface Dot<T> {
  readonly x: number;
  readonly y: number;
  readonly row: number;
  readonly col: number;
  readonly test: T;
}
export interface Ridge<T> {
  readonly key: string;
  /** A tested value, or a line drawn between two of them. */
  readonly tested: boolean;
  readonly known: boolean;
  readonly points: readonly { readonly x: number; readonly y: number }[];
  /** Where nothing gained or lost, and the best return, would be drawn on this ridge. */
  readonly zero: number;
  readonly top: number;
  readonly foot: number;
  /** 0 at the back, 1 at the front. */
  readonly near: number;
  readonly dots: readonly Dot<T>[];
}

const BETWEEN = 3;
const STEPS = 8;
const BACK = 0.56;

/** Every ridge, back to front, in pixels of a w by h drawing. */
export function ridgesOf<T extends Tried>(g: Grid<T>, w: number, h: number): Ridge<T>[] {
  const span = g.high > g.low ? g.high - g.low : 1;
  const last = g.rows.length - 1;
  const columns = g.cols.length - 1;
  const room = h * 0.46;
  const rowAt = (r: number): readonly (number | null)[] => (g.cells[r] ?? []).map((c) => c?.value ?? null);
  const line = (key: string, depth: number, row: readonly (number | null)[], dots: number | null): Ridge<T> => {
    const near = last <= 0 ? 1 : depth / last;
    const scale = BACK + (1 - BACK) * near ** 1.2;
    const foot = h * 0.42 + h * 0.54 * near ** 1.35;
    const lift = room * (0.62 + 0.38 * near);
    const known = row.every((v) => v !== null);
    const y = (v: number): number => foot - ((v - g.low) / span) * lift;
    const x = (c: number): number => w / 2 + (columns <= 0 ? 0 : c / columns - 0.5) * w * 0.94 * scale;
    const values = eased(known ? row.map((v) => v ?? g.low) : row.map(() => g.low), STEPS);
    return {
      key,
      tested: dots !== null,
      known,
      points: values.map((v, i) => ({ x: x(i / STEPS), y: y(v) })),
      zero: y(0),
      top: y(g.high),
      foot,
      near,
      dots: dots === null ? [] : (g.cells[dots] ?? []).flatMap((test, col) => (test === null ? [] : [{ x: x(col), y: y(test.value), row: dots, col, test }])),
    };
  };
  const out: Ridge<T>[] = [];
  for (let r = 0; r <= last; r += 1) {
    const here = rowAt(r);
    out.push(line(`s${String(r)}`, r, here, r));
    if (r === last) break;
    const next = rowAt(r + 1);
    for (let k = 1; k <= BETWEEN; k += 1) {
      const t = k / (BETWEEN + 1);
      const mixed = here.map((v, c) => {
        const n = next[c] ?? null;
        return v === null || n === null ? null : eased([v, n], BETWEEN + 1)[k] ?? null;
      });
      out.push(line(`b${String(r)}-${String(k)}`, r + t, mixed, null));
    }
  }
  return out;
}

/** The tested pair with the best return. */
export const peakOf = <T>(dots: readonly Dot<T & Tried>[]): Dot<T & Tried> | null => dots.reduce<Dot<T & Tried> | null>((best, d) => (best === null || d.test.value > best.test.value ? d : best), null);

/** The dot a pointer means: the nearest one within reach. */
export function dotAt<T>(dots: readonly Dot<T>[], x: number, y: number, reach: number): Dot<T> | null {
  let best: Dot<T> | null = null;
  let gap = reach * reach;
  for (const d of dots) {
    const far = (d.x - x) ** 2 + (d.y - y) ** 2;
    if (far <= gap) {
      gap = far;
      best = d;
    }
  }
  return best;
}

/** One step along a ridge or to the next ridge, staying on the map. */
export function stepTo<T>(dots: readonly Dot<T>[], from: Dot<T>, key: string): Dot<T> {
  const by = key === "ArrowLeft" ? [0, -1] : key === "ArrowRight" ? [0, 1] : key === "ArrowUp" ? [-1, 0] : key === "ArrowDown" ? [1, 0] : [0, 0];
  return dots.find((d) => d.row === from.row + (by[0] ?? 0) && d.col === from.col + (by[1] ?? 0)) ?? from;
}
