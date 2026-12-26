// A basket with a loss floor, SPEC.md "Structured products (paper)": constant-proportion
// protection. Each step the basket holds multiplier x (value above the floor), at most all of
// it, and the rest in cash. Values are ratios of the start, never money.

export interface Leg {
  /** Share of the basket; the legs' weights add to 1. */
  readonly weight: number;
  /** The leg's own value over time, as a ratio of its start, in time order. */
  readonly points: readonly { readonly at: number; readonly value: number }[];
}
export interface BasketPoint {
  readonly at: number;
  /** With the floor. */
  readonly value: number;
  /** The same legs with no floor. */
  readonly plain: number;
  /** Share of the basket invested over the step that ended here, 0 to 1. */
  readonly invested: number;
}

export function basket(legs: readonly Leg[], floor: number, multiplier: number): BasketPoint[] {
  const times = [...new Set(legs.flatMap((l) => l.points.map((p) => p.at)))].sort((a, b) => a - b);
  const next = legs.map(() => 0);
  const held = legs.map(() => 1);
  let value = 1;
  let plain = 1;
  return times.map((at) => {
    // The legs' combined return over this step, at their fixed weights.
    let move = 0;
    legs.forEach((l, i) => {
      const before = held[i] ?? 1;
      let now = before;
      for (let k = next[i] ?? 0; k < l.points.length; k += 1) {
        const p = l.points[k];
        if (p === undefined || p.at > at) break;
        now = p.value;
        next[i] = k + 1;
      }
      held[i] = now;
      if (before > 0) move += l.weight * (now / before - 1);
    });
    const invested = value <= floor ? 0 : Math.min(1, (multiplier * (value - floor)) / value);
    value *= 1 + invested * move;
    plain *= 1 + move;
    return { at, value, plain, invested };
  });
}

/** The deepest fall from any earlier high, as a ratio of that high. */
export function deepestFall(values: readonly number[]): number {
  let high = 1;
  let worst = 0;
  for (const v of values) {
    high = Math.max(high, v);
    worst = Math.max(worst, 1 - v / high);
  }
  return worst;
}
