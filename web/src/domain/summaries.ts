import { formatPrice, tickClock } from "./format.js";
import { SHOCK_LABEL, type ShockKind } from "./runs.js";

// One-sentence text versions of the charts, for screen readers (docs/ui-spec.md
// "Charts get a text summary"). Pure.

export interface Window {
  readonly kind: ShockKind;
  readonly from: number;
  readonly to: number;
}

const pctChange = (from: number, to: number): string => {
  if (from === 0) return "";
  const p = ((to - from) / from) * 100;
  const r = Math.round(p * 10) / 10;
  return r === 0 ? "unchanged" : `${r > 0 ? "up" : "down"} ${String(Math.abs(r))}%`;
};

const shocksText = (windows: readonly Window[]): string =>
  windows.length === 0 ? "No shocks." : `Shocks: ${windows.map((w) => `${SHOCK_LABEL[w.kind]} from ${tickClock(w.from)} to ${tickClock(w.to)}`).join("; ")}.`;

/** "Price went from $1.23 to $0.04 (down 96.7%) over 10:00. Shocks: Rug pull from 4:12 to 9:59." */
export function priceSummary(points: readonly { tick: number; price: string }[], windows: readonly Window[]): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return "No price data.";
  const change = pctChange(Number(first.price), Number(last.price));
  return `Price went from ${formatPrice(first.price)} to ${formatPrice(last.price)}${change === "" ? "" : ` (${change})`} over ${tickClock(last.tick - first.tick)}. ${shocksText(windows)}`;
}

/** Lowest point and end of an equity curve, in USDC. */
export function equitySummary(name: string, points: readonly { tick: number; value: number }[], windows: readonly Window[]): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return `${name}: no equity data.`;
  let low = first;
  for (const p of points) if (p.value < low.value) low = p;
  const usd = (v: number): string => `${v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} USDC`;
  return `${name}: equity went from ${usd(first.value)} to ${usd(last.value)} (${pctChange(first.value, last.value)}), lowest ${usd(low.value)} at ${tickClock(low.tick)}. ${shocksText(windows)}`;
}
