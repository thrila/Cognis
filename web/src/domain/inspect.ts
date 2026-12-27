import type { Inspection } from "../api/schemas.js";

// A strategy file looked at on real bars: what it says about the bar that was clicked.

export interface Seen {
  readonly time: number;
  readonly close: number;
  readonly values: readonly { readonly label: string; readonly value: number | null }[];
  readonly signals: readonly string[];
  readonly ask: { readonly side: "long" | "short"; readonly because: readonly string[] } | null;
}
/** The bar at `index`, or the last one when there is none. */
export function seenAt(x: Inspection, index: number): Seen | null {
  const i = Math.min(x.candles.length - 1, Math.max(0, index));
  const bar = x.candles[i];
  if (bar === undefined) return null;
  const [time, , , , close] = bar;
  const ask = x.asks.find((a) => a.time === time);
  return {
    time,
    close,
    values: x.plots.map((p) => ({ label: p.label, value: p.values[i] ?? null })),
    signals: x.signals.filter((s) => s.times.includes(time)).map((s) => s.name),
    ask: ask === undefined ? null : { side: ask.side, because: ask.because },
  };
}
/** The bar a click landed on. */
export const indexOf = (x: Inspection, time: number): number => x.candles.findIndex((c) => c[0] === time);

const BECAUSE = (names: readonly string[]): string => (names.length === 0 ? "" : ` because of ${names.join(", ").replace(/, ([^,]*)$/, " and $1")}`);
export const askWords = (s: Seen): string => (s.ask === null ? "Asks for nothing here" : `Would go ${s.ask.side}${BECAUSE(s.ask.because)}`);

/** Said when a file never asks: the signal that is true least often is the one to loosen first. */
export function quietWords(x: Inspection): string | null {
  if (x.asks.length > 0 || x.candles.length === 0) return null;
  const least = [...x.signals].sort((a, b) => a.times.length - b.times.length)[0];
  return least === undefined ? "It asks for no trade on these bars." : `It asks for no trade on these bars. "${least.name}" was true on ${String(least.times.length)} of ${String(x.candles.length)}.`;
}
