import type { BacktestTrade } from "./backtest.js";
import type { Param } from "./script/script.js";
import type { Edge } from "./sizing.js";
import { BAR_MS, type Candle, type Timeframe } from "../model/venue.js";

// Many backtests at once (SPEC.md "Many backtests at once"): which variants to try, how hard a
// result must be to believe after trying that many, and how one did in each kind of market. Pure.

export const MAX_TESTS = 36;
/** A map is asked for in this many parts, each within MAX_TESTS. */
export const MAP_PARTS = 4;
/** Fewer trades than this are not ranked: a few lucky ones top every list. */
export const MIN_RANKED_TRADES = 10;
const FACTORS = [0.5, 1, 2] as const;
/** Twelve steps, about 19% apart, from 0.35 to 2.38 times; the seventh is 1. */
const MAP_FACTORS = Array.from({ length: 12 }, (_, i) => 2 ** ((i - 6) / 4));

export interface Variant {
  readonly stop: number;
  readonly take: number;
}
const two = (v: number): number => Math.round(v * 100) / 100;
/** The playbook's own stop and target, each halved, kept and doubled. Without a target, twice the stop. */
export function variants(stop: number, take: number | null, side: "long" | "short"): Variant[] {
  return grid(stop, take, side, FACTORS);
}
/** The stops and targets of the whole map, smallest first. */
export function mapOf(stop: number, take: number | null, side: "long" | "short"): { stops: number[]; takes: number[] } {
  const all = grid(stop, take, side, MAP_FACTORS);
  return { stops: [...new Set(all.map((v) => v.stop))], takes: [...new Set(all.map((v) => v.take))] };
}
/** One part of the map around a playbook (MN-SW-2): three of its twelve stops, with every target. */
export function mapPart(stop: number, take: number | null, side: "long" | "short", part: number): Variant[] {
  const all = grid(stop, take, side, MAP_FACTORS);
  const stops = [...new Set(all.map((v) => v.stop))];
  return all.filter((v) => stops.indexOf(v.stop) % MAP_PARTS === part);
}
function grid(stop: number, take: number | null, side: "long" | "short", factors: readonly number[]): Variant[] {
  const base = take ?? stop * 2;
  const within = (v: number, most: number): number => Math.min(most, Math.max(0.1, two(v)));
  const stops = new Set(factors.map((f) => within(stop * f, 20)));
  const takes = new Set(factors.map((f) => within(base * f, side === "short" ? 99 : 100)));
  return [...stops].flatMap((s) => [...takes].map((t) => ({ stop: s, take: t })));
}

/** One variable of a strategy file, and the values of it to try. */
export interface Axis {
  readonly name: string;
  readonly label: string;
  readonly values: readonly number[];
  /** Where the strategy's own value is among them. */
  readonly own: number;
}
const MAP_SIDE = 12;
/** Up to twelve values over the whole of a variable's range, its own one of them. Null for a switch. */
export function axisOf(p: Param): Axis | null {
  if (p.range === null || typeof p.value !== "number") return null;
  const { min, max, step } = p.range;
  const { value } = p;
  const steps = Math.floor((max - min) / step + 1e-9);
  const count = Math.min(MAP_SIDE, steps + 1);
  const tidy = (v: number): number => Number(v.toPrecision(12));
  const grid = Array.from({ length: count }, (_, i) => tidy(Math.min(max, min + step * Math.round((i * steps) / Math.max(1, count - 1)))));
  // The nearest makes room for the strategy's own value.
  let near = 0;
  grid.forEach((v, i) => {
    if (Math.abs(v - value) < Math.abs((grid[near] ?? 0) - value)) near = i;
  });
  const values = [...new Set(grid.map((v, i) => (i === near ? value : v)))].sort((x, y) => x - y);
  return { name: p.name, label: p.label, values, own: values.indexOf(value) };
}
/** Which values each test takes. `y` is null when only one variable is swept. */
export interface Pair {
  readonly x: number;
  readonly y: number | null;
}
const pairsOf = (xs: readonly number[], ys: readonly (number | null)[]): Pair[] => xs.flatMap((x) => ys.map((y) => ({ x, y })));
/** A quarter of the map over two variables (MN-SW-2). */
export const pairsPart = (x: Axis, y: Axis | null, part: number): Pair[] => pairsOf(x.values.filter((_, i) => i % MAP_PARTS === part), y?.values ?? [null]);
/** The strategy's own values and one either side, up to nine. */
export function pairsNear(x: Axis, y: Axis | null): Pair[] {
  const three = (a: Axis): number[] => [a.own - 2, a.own, a.own + 2].flatMap((i) => a.values[i] ?? []);
  return pairsOf(three(x), y === null ? [null] : three(y));
}

/** How many standard errors above zero the average trade is. */
export const tOf = (e: Edge): number => e.sharpe * Math.sqrt(e.trades);
/** About how far above zero the best of this many tests lands when none of them has an edge. */
export const luckBar = (tests: number): number => (tests <= 1 ? 0 : Math.sqrt(2 * Math.log(tests)));

/** How the market moved over the ten days before a trade opened: known then, so no look-ahead. */
export const REGIMES = ["rising", "falling", "sideways"] as const;
export type Regime = (typeof REGIMES)[number];
const LOOK_MS = 10 * 86_400_000;
const MOVE_BPS = 500n;

export interface RegimeResult {
  readonly regime: Regime;
  readonly trades: number;
  readonly wins: number;
  readonly pnl: bigint;
}
export function byRegime(trades: readonly BacktestTrade[], candles: readonly Candle[], timeframe: Timeframe): RegimeResult[] {
  const bars = Math.round(LOOK_MS / BAR_MS[timeframe]);
  const at = new Map(candles.map((c, i) => [c.time, i]));
  const of = (t: BacktestTrade): Regime | null => {
    const i = at.get(t.openedAt);
    if (i === undefined || i < 1) return null;
    const now = candles[i - 1];
    // Early trades have less behind them: use what there is.
    const then = candles[Math.max(0, i - 1 - bars)];
    if (now === undefined || then === undefined || then.close <= 0n) return null;
    const move = ((now.close - then.close) * 10_000n) / then.close;
    return move >= MOVE_BPS ? "rising" : move <= -MOVE_BPS ? "falling" : "sideways";
  };
  const placed = trades.map((t) => ({ t, regime: of(t) }));
  return REGIMES.map((regime) => {
    const mine = placed.filter((p) => p.regime === regime).map((p) => p.t);
    return { regime, trades: mine.length, wins: mine.filter((t) => t.pnl > 0n).length, pnl: mine.reduce((sum, t) => sum + t.pnl, 0n) };
  });
}

/** What the bars cover, and how many are missing between the first and the last. */
export function coverage(candles: readonly Candle[], timeframe: Timeframe): { from: number; to: number; bars: number; missing: number } {
  const first = candles[0];
  const last = candles.at(-1);
  if (first === undefined || last === undefined) return { from: 0, to: 0, bars: 0, missing: 0 };
  return { from: first.time, to: last.time + BAR_MS[timeframe], bars: candles.length, missing: Math.max(0, (last.time - first.time) / BAR_MS[timeframe] + 1 - candles.length) };
}
