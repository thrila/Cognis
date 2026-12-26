import type { Sweep } from "../api/schemas.js";

// Several sweeps read as one. Each market is swept by itself, so the screen can fill in as they
// finish; the bar for luck then has to be raised to the whole number of tests.

/** Fewer trades than this are not ranked (core/sweep.ts on the server). */
export const MIN_RANKED = 10;
/** One test, with what its values are of. */
export type Test = Sweep["tests"][number] & { readonly axes: Sweep["axes"] };

/** About how far above zero the best of this many tests lands when none has an edge. */
export const luckBar = (tests: number): number => (tests <= 1 ? 0 : Math.sqrt(2 * Math.log(tests)));

export interface Joined {
  readonly tests: readonly Test[];
  readonly bar: number;
  readonly best: Test | null;
  readonly beats: number;
}
export function join(parts: readonly Sweep[]): Joined {
  const tests = parts.flatMap((p) => p.tests.map((t) => ({ ...t, axes: p.axes }))).sort((a, b) => (b.t ?? -Infinity) - (a.t ?? -Infinity));
  const bar = luckBar(tests.length);
  const top = tests[0];
  return { tests, bar, best: top === undefined || top.t === null ? null : top, beats: tests.filter((x) => x.t !== null && x.t > bar).length };
}
