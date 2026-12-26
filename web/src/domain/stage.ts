import type { Bar } from "./prices.js";

// The full-width picture of a run: grey prices, the user's trades on them, and the open trade
// between its stop and its target. Geometry in percent of the drawing, so it needs no browser.

export interface Fill {
  readonly kind: string;
  readonly side: string;
  readonly status: string;
  readonly price: string | null;
  readonly pnl: string | null;
  readonly created_at: number;
}
export interface Deal {
  readonly from: number;
  readonly entry: number;
  readonly to: number | null;
  readonly exit: number | null;
  readonly good: boolean;
}

/** Filled orders as trades: each entry with the exit that closed it. */
export function dealsOf(orders: readonly Fill[]): Deal[] {
  const out: Deal[] = [];
  let open: { from: number; entry: number } | null = null;
  for (const o of [...orders].sort((a, b) => a.created_at - b.created_at)) {
    if (o.status !== "filled" || o.price === null) continue;
    if (o.kind === "open") open = { from: o.created_at, entry: Number(o.price) };
    else if (open !== null) {
      out.push({ ...open, to: o.created_at, exit: Number(o.price), good: !(o.pnl ?? "0").startsWith("-") });
      open = null;
    }
  }
  if (open !== null) out.push({ ...open, to: null, exit: null, good: true });
  return out;
}

const SHOWN = 96;
const MOST = 240;
/** The bars to show: the latest, reaching back to where an open trade began when it can. */
export function shownBars(bars: readonly Bar[], since: number | null): readonly Bar[] {
  const at = since === null ? -1 : bars.findLastIndex((b) => b[0] <= since);
  const need = at < 0 ? SHOWN : Math.min(MOST, Math.max(SHOWN, bars.length - at + 12));
  return bars.slice(-need);
}

/** How much of the width prices take: the rest is room for the labels. */
const FILLED = 80;
export interface StageScale {
  /** The middle of the bar a moment falls in. Null: before the first bar. */
  readonly x: (at: number) => number | null;
  readonly y: (price: number) => number;
  readonly step: number;
}
/** `levels`: prices that must be in view as well as the bars. */
export function stageScale(bars: readonly Bar[], levels: readonly number[]): StageScale {
  const low = Math.min(...bars.map((b) => b[3]), ...levels);
  const high = Math.max(...bars.map((b) => b[2]), ...levels);
  const span = high > low ? high - low : 1;
  const step = FILLED / Math.max(1, bars.length);
  return {
    step,
    x: (at) => {
      const i = bars.findLastIndex((b) => b[0] <= at);
      return i < 0 ? null : (i + 0.5) * step;
    },
    // The top third stays clear for the figures over it.
    y: (price) => Math.min(100, Math.max(0, 94 - ((price - low) / span) * 60)),
  };
}

export interface Room {
  /** Dollars until Cognis stops the run, never below zero. */
  readonly left: number;
  readonly percent: number;
  readonly line: "day" | "whole";
}
/** Which of the two lines is nearer, and how much of the way to it is left. */
export function roomLeft(r: { readonly equity: number; readonly daily: number; readonly dayStart: number; readonly whole: number; readonly start: number }): Room {
  const day = r.equity - r.daily;
  const all = r.equity - r.whole;
  const line = day < all ? "day" : "whole";
  const left = Math.max(0, Math.min(day, all));
  const from = line === "day" ? r.dayStart - r.daily : r.start - r.whole;
  return { left, line, percent: from <= 0 ? 0 : Math.min(100, (left / from) * 100) };
}
