import type { OptimisePart } from "../api/schemas.js";
import { shown } from "./strategy-file.js";
import { luckBar } from "./sweep.js";

// Many versions of one strategy, and which of them are only noise. The server says what is wrong
// with each by itself; how its neighbours did can only be seen once they are all here.

type Row = OptimisePart["tests"][number];
export type Noise = Row["noise"][number] | "alone";
export interface Version extends Omit<Row, "noise"> {
  readonly noise: readonly Noise[];
  /** The lower of its own evidence and the middle of its neighbourhood's. */
  readonly steady: number | null;
}
export const WHY: Readonly<Record<Noise, string>> = {
  few_trades: "Too few trades",
  one_trade: "One trade made it all",
  one_stretch: "Worked in one stretch only",
  alone: "Its neighbours lost",
};
/** How many of the nearest versions one is judged with. */
export const NEAR = 4;

const middle = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const k = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[k] ?? 0) : ((s[k - 1] ?? 0) + (s[k] ?? 0)) / 2;
};

/** The `NEAR` closest to each, every variable counting the same however wide it is. */
function nearest(rows: readonly Row[], at: Row, spans: readonly number[]): Row[] {
  const far = (r: Row): number => r.values.reduce((n, v, k) => n + ((v - (at.values[k] ?? 0)) / (spans[k] ?? 1)) ** 2, 0);
  return rows
    .filter((r) => r.n !== at.n)
    .sort((a, b) => far(a) - far(b) || a.n - b.n)
    .slice(0, NEAR);
}

export interface Judged {
  /** Quiet ones first, then by steadiness. */
  readonly versions: readonly Version[];
  readonly quiet: number;
  /** Quiet ones whose own evidence and neighbourhood both clear luck. */
  readonly beats: number;
  readonly bar: number;
}
/** `planned`: how many tests the whole run has, which is what luck is judged by (MN-OP-2). */
export function judge(parts: readonly OptimisePart[]): Judged {
  const rows = parts.flatMap((p) => p.tests);
  const spans = (parts[0]?.axes ?? []).map((a) => Math.max(...a.values) - Math.min(...a.values) || 1);
  const bar = luckBar(parts[0]?.tests_planned ?? 0);
  const versions = rows
    .map((r): Version => {
      const near = nearest(rows, r, spans);
      const made = Number(r.net_pnl) > 0;
      const alone = made && near.length > 0 && near.filter((x) => Number(x.net_pnl) > 0).length * 2 < near.length;
      const steady = r.t === null ? null : Math.min(r.t, middle([r, ...near].map((x) => x.t ?? 0)));
      return { ...r, noise: alone ? [...r.noise, "alone"] : r.noise, steady };
    })
    .sort((a, b) => Number(a.noise.length > 0) - Number(b.noise.length > 0) || (b.steady ?? -Infinity) - (a.steady ?? -Infinity) || a.n - b.n);
  const calm = versions.filter((v) => v.noise.length === 0);
  return { versions, quiet: calm.length, beats: calm.filter((v) => v.steady !== null && v.steady > bar).length, bar };
}

export function says(j: Judged): string {
  const n = j.versions.length;
  if (n === 0) return "";
  if (j.quiet === 0) return `All ${String(n)} are noise.`;
  return j.beats === 0 ? `None of ${String(n)} beats luck.` : `${String(j.beats)} of ${String(n)} ${j.beats === 1 ? "beats" : "beat"} luck.`;
}

export const valuesText = (axes: readonly { readonly label: string }[], values: readonly number[]): string => values.map((v, k) => `${axes[k]?.label ?? ""}: ${shown(v)}`).join(" · ");

/** A record's trades as a table for a spreadsheet, every cent in it. */
export const tradesCsv = (trades: readonly { readonly symbol: string; readonly side: string; readonly opened_at: number; readonly closed_at: number; readonly entry: string; readonly exit: string; readonly size: string; readonly pnl: string; readonly reason: string }[]): string =>
  ["opened,closed,market,side,entry,exit,size,pnl_after_fees,closed_by", ...trades.map((t) => [new Date(t.opened_at).toISOString(), new Date(t.closed_at).toISOString(), t.symbol, t.side, t.entry, t.exit, t.size, t.pnl, t.reason].join(","))].join("\n") + "\n";
