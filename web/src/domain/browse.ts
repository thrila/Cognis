import { shortUsd } from "./hunt.js";

// Words for a list of assets.

const CLASS: Record<string, string> = { crypto: "Crypto", equities: "Stocks", equity: "Stocks", commodities: "Commodities", commodity: "Commodities", fx: "Currencies", forex: "Currencies", index: "Indices", indices: "Indices", other: "Other" };
export const className = (c: string): string => CLASS[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, " ");

/** "DezX…B263": enough of an address to tell two tokens of one name apart. */
export const shortMint = (mint: string): string => (mint.length <= 11 ? mint : `${mint.slice(0, 4)}…${mint.slice(-4)}`);

/** A price at a length that shows it: four places under $10 (currencies move in the fourth), and tiny ones keep three digits that matter. */
export function tokenPrice(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "$0";
  // "$1,534.40", not "$1,534.4"; a whole number stays whole.
  if (v >= 1) return `$${v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(Number(v.toFixed(2))) ? 0 : 2, maximumFractionDigits: v < 10 ? 4 : 2 })}`;
  const places = Math.min(18, 2 - Math.floor(Math.log10(v)));
  return `$${v.toFixed(places).replace(/0+$/, "")}`;
}
export const change = (pct: number | null): { text: string; good: boolean | null } => (pct === null || !Number.isFinite(pct) ? { text: "", good: null } : { text: `${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct).toFixed(1)}%`, good: pct >= 0 });
export const size = (v: number | null): string => (v === null ? "" : shortUsd(v));
