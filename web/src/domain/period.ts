import { TIMEFRAMES } from "./strategy-file.js";

// Which bars a test trades on, as the screen holds it. The server cuts it from what is not sealed.

export type Period = { readonly kind: "all" } | { readonly kind: "last"; readonly bars: number } | { readonly kind: "dates"; readonly from: string; readonly to: string };
export const ALL: Period = { kind: "all" };
/** Fewer bars than this are refused (core/period.ts on the server). */
export const MIN_BARS = 50;
export const LAST = [250, 500, 1_000, 2_000] as const;

const DAY = 86_400_000;
const BAR: Record<string, number> = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000 };
/** A day from a date field, UTC; null while it is not one. */
export function dayOf(text: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const at = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(at) && at >= 0 && new Date(at).toISOString().startsWith(text) ? at : null;
}

/** What the API takes. Undefined: every bar. Both days are included. */
export function periodBody(p: Period): { from?: number; to?: number; bars?: number } | undefined {
  if (p.kind === "all") return undefined;
  if (p.kind === "last") return { bars: p.bars };
  const [from, to] = [dayOf(p.from), dayOf(p.to)];
  return { ...(from === null ? {} : { from }), ...(to === null ? {} : { to: to + DAY }) };
}

/** What is wrong with it, in words, or null. */
export function periodProblem(p: Period, timeframe: string): string | null {
  if (p.kind !== "dates") return null;
  const [from, to] = [dayOf(p.from), dayOf(p.to)];
  if (from === null || to === null) return "Pick both days.";
  if (to < from) return "It must end after it starts.";
  const bars = (to + DAY - from) / (BAR[timeframe] ?? DAY);
  return bars < MIN_BARS ? `Too short: that is ${String(Math.floor(bars))} bars of ${TIMEFRAMES.find((t) => t.value === timeframe)?.label ?? timeframe}, and a test needs ${String(MIN_BARS)}.` : null;
}

export const dateText = (at: number): string => new Date(at).toISOString().slice(0, 10);
