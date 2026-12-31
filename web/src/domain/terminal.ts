import type { Column } from "./results.js";

// What Home adds up and ranks. Pure.

export type Mode = "paper" | "sandbox" | "live";
interface Run {
  readonly mode: Mode;
  readonly equity: string;
  readonly start_of_day: string;
  readonly position: unknown;
}
export interface Total {
  readonly mode: Mode;
  readonly runs: number;
  readonly equity: number;
  readonly today: number;
  readonly open: number;
}
const cents = (v: string): number => Math.round(Number(v) * 100);

/** One total for each kind of money that has a run: paper is never added to real. */
export function totals(runs: readonly Run[]): Total[] {
  return (["live", "sandbox", "paper"] as const).flatMap((mode) => {
    const mine = runs.filter((r) => r.mode === mode);
    if (mine.length === 0) return [];
    const equity = mine.reduce((n, r) => n + cents(r.equity), 0);
    const dawn = mine.reduce((n, r) => n + cents(r.start_of_day), 0);
    return [{ mode, runs: mine.length, equity: equity / 100, today: (equity - dawn) / 100, open: mine.filter((r) => r.position !== null).length }];
  });
}

export interface Mover {
  readonly symbol: string;
  readonly price: number | null;
  readonly change: number;
  /** Its change beside the largest one shown, 0 to 1. */
  readonly share: number;
}
/** The markets that moved most in a day, either way, furthest up first. */
export function movers(all: readonly { readonly symbol: string; readonly price_usd?: number | null | undefined; readonly change_24h_pct?: number | null | undefined }[], most: number): Mover[] {
  const known = all.flatMap((a) => (typeof a.change_24h_pct === "number" ? [{ symbol: a.symbol, price: a.price_usd ?? null, change: a.change_24h_pct }] : []));
  const top = known.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.symbol.localeCompare(b.symbol)).slice(0, most);
  const far = Math.abs(top[0]?.change ?? 0) || 1;
  return top.map((m) => ({ ...m, share: Math.abs(m.change) / far })).sort((a, b) => b.change - a.change);
}

/** What each closed trade made, oldest first. */
export const tradeResults = (orders: readonly { readonly kind: string; readonly status: string; readonly pnl: string | null; readonly created_at: number }[]): Column[] =>
  orders
    .flatMap((o) => (o.kind !== "open" && o.status === "filled" && o.pnl !== null ? [{ at: o.created_at, value: Number(o.pnl) }] : []))
    .sort((a, b) => a.at - b.at);

/** What a run trades, in a word or two: the market it is in, its only one, or how many it watches. */
export const marketsOf = (run: { readonly symbol: string; readonly universe: readonly string[]; readonly position: { readonly symbol: string } | null }): string =>
  run.position !== null ? run.position.symbol : run.universe.length > 1 ? `${String(run.universe.length)} markets` : run.symbol;
