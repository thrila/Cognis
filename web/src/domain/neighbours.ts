import type { Sweep } from "../api/schemas.js";
import { join, type Test } from "./sweep.js";
import type { Spot, Tried } from "./terrain.js";

// What the versions around a strategy say about it, in numbers the test screen can print.

export interface Neighbour extends Tried {
  readonly own: boolean;
  readonly trades: number;
  readonly test: Test;
}
export interface Around {
  readonly places: readonly Neighbour[];
  readonly plan: readonly Spot[];
  readonly won: number;
  /** Tests that clear what luck alone would reach over all of them. */
  readonly beats: number;
  readonly total: number;
}

/** The second variable runs along a ridge. With only one, it does, and there is one ridge. */
const spotOf = (x: number, y: number | null): Spot => (y === null ? { down: 0, along: x } : { down: x, along: y });

/** `size`: the account's start, in dollars. */
export function aroundOf(parts: readonly Sweep[], size: number): Around {
  const { tests, beats } = join(parts);
  const map = parts[0]?.map;
  const places = tests.map((t) => ({ ...spotOf(t.x, t.y), value: size > 0 ? (Number(t.net_pnl) / size) * 100 : 0, own: t.own, trades: t.trades, test: t }));
  const plan = map === undefined ? [] : map.xs.flatMap((x) => (map.ys.length === 0 ? [spotOf(x, null)] : map.ys.map((y) => spotOf(x, y))));
  return { places, plan, won: places.filter((p) => p.value > 0).length, beats, total: map === undefined ? places.length : plan.length };
}

/** Whether every part was tested on exactly these bars. New prices can arrive between two requests. */
export const sameBars = (parts: readonly Sweep[], from: number, to: number): boolean => parts.every((p) => p.markets.every((m) => m.from === from && m.to === to));

/** One honest sentence about them, once every test is in. */
export function saysAround(a: Around): string {
  const n = String(a.places.length);
  if (a.places.length === 0) return "";
  const made = a.won === 0 ? `None of the ${n} versions around it made money.` : a.won === a.places.length ? `All ${n} versions around it made money.` : `${String(a.won)} of ${n} versions around it made money.`;
  const luck = a.beats === 0 ? "None beats luck: try this many and one always looks good." : `${String(a.beats)} ${a.beats === 1 ? "beats" : "beat"} what luck would reach.`;
  return `${made} ${luck}`;
}
