import type { Sweep } from "../api/schemas.js";
import { join, type Test } from "./sweep.js";

// What the versions around a strategy say about it, in numbers the test screen can print.

export interface Neighbour {
  readonly stop: number;
  readonly take: number;
  readonly value: number;
  readonly own: boolean;
  readonly trades: number;
  readonly test: Test;
}
export interface Around {
  readonly places: readonly Neighbour[];
  readonly plan: readonly { readonly stop: number; readonly take: number }[];
  readonly won: number;
  /** Tests that clear what luck alone would reach over all of them. */
  readonly beats: number;
  readonly total: number;
}

/** `size`: the account's start, in dollars. */
export function aroundOf(parts: readonly Sweep[], size: number): Around {
  const { tests, beats } = join(parts);
  const map = parts[0]?.map;
  const places = tests.map((t) => ({ stop: t.stop_loss_pct, take: t.take_profit_pct, value: size > 0 ? (Number(t.net_pnl) / size) * 100 : 0, own: t.own, trades: t.trades, test: t }));
  const plan = map === undefined ? [] : map.stops.flatMap((stop) => map.takes.map((take) => ({ stop, take })));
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
