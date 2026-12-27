import type { Hunt, HuntSpec } from "../api/schemas.js";

// A token hunt as the page edits it: starting points, the words for each filter and exit, and
// where a trial stands. The server owns every rule.

export const START: HuntSpec = {
  name: "My strategy",
  filters: { stage: "any", launchpads: ["pump.fun"], min_age_min: 5, max_age_min: 1_440, min_liquidity_usd: 10_000, min_mcap_usd: 20_000, max_mcap_usd: 5_000_000, min_holders: 150, min_traders_1h: 50, min_volume_1h_usd: 10_000, max_dev_pct: 5, max_top_holders_pct: 30, safe_rights: true },
  entry: { min_change_5m_pct: 5, max_change_5m_pct: 60, min_buy_share_pct: 55 },
  exit: { stop_loss_pct: 20, take_profit_pct: 50, trailing_pct: 15, max_hold_min: 60 },
  guardrails: { bankroll_sol: 5, per_trade_sol: 0.1, max_open: 3, max_trades_per_day: 40, max_losses_in_row: 5, daily_loss_sol: 0.5, total_loss_sol: 1, max_round_trip_pct: 6 },
};

/** Starting points by how early they buy. Names of settings, not advice. */
export const PRESETS: readonly { id: string; label: string; spec: HuntSpec }[] = [
  { id: "new", label: "New launches", spec: { ...START, name: "New launches" } },
  { id: "graduated", label: "Just graduated", spec: { ...START, name: "Just graduated", filters: { ...START.filters, stage: "graduated", min_liquidity_usd: 25_000, min_mcap_usd: 60_000, min_holders: 300 } } },
  { id: "week", label: "This week", spec: { ...START, name: "This week", filters: { ...START.filters, max_age_min: 10_080, min_liquidity_usd: 15_000 }, entry: { ...START.entry, min_change_5m_pct: 3 } } },
];

/** Where Solana tokens are launched. Real trades are open on Pump.fun only; the server holds to that. */
export const LAUNCHPADS: readonly { id: string; name: string; live: boolean }[] = [
  { id: "pump.fun", name: "Pump.fun", live: true },
  { id: "letsbonk.fun", name: "LetsBonk", live: false },
  { id: "raydium-launchlab", name: "LaunchLab", live: false },
  { id: "met-dbc", name: "Meteora", live: false },
  { id: "bags.fun", name: "Bags", live: false },
  { id: "moonshot", name: "Moonshot", live: false },
  { id: "jup-studio", name: "Jupiter Studio", live: false },
];
export const launchpadName = (id: string): string => LAUNCHPADS.find((l) => l.id === id)?.name ?? id;
/** Picks or drops one; the last one stays, since a strategy needs somewhere to look. */
export const toggled = (on: readonly string[], id: string): string[] => (on.includes(id) ? (on.length === 1 ? [...on] : on.filter((x) => x !== id)) : LAUNCHPADS.map((l) => l.id).filter((x) => x === id || on.includes(x)));
export const paperOnly = (on: readonly string[]): boolean => on.some((id) => LAUNCHPADS.find((l) => l.id === id)?.live !== true);

const FILTER_WORDS: Record<string, string> = {
  launchpad: "Another launchpad",
  stage: "Wrong stage",
  age: "Too new or too old",
  liquidity: "Too little liquidity",
  mcap: "Market cap out of range",
  holders: "Too few holders",
  traders: "Too few traders",
  volume: "Too little volume",
  dev: "Maker holds too much",
  top_holders: "Top holders hold too much",
  rights: "Maker can print or freeze",
  move: "Not moving right",
  buyers: "More selling than buying",
};
export const filterWords = (f: string): string => FILTER_WORDS[f] ?? f;

const EXIT_WORDS: Record<string, string> = { stop: "Stop", target: "Target", trailing: "Trailing stop", time: "Time up", no_price: "No buyers", loss_limit: "Loss limit", requested: "You stopped it", kept: "You kept it" };
export const exitWords = (e: string): string => EXIT_WORDS[e] ?? e;

const NEED_WORDS: Record<string, string> = { time: "more time", trades: "more trades", profit: "a profit" };
export function trialWords(t: NonNullable<Hunt["trial"]>): string {
  if (t.passed) return "Trial passed";
  return `Needs ${t.needs.map((n) => NEED_WORDS[n] ?? n).join(", ").replace(/, ([^,]*)$/, " and $1")}`;
}

/** "$12.3K": a token's size, only ever to compare. */
export function shortUsd(v: number): string {
  const [n, unit] = v >= 1e9 ? [v / 1e9, "B"] : v >= 1e6 ? [v / 1e6, "M"] : v >= 1e3 ? [v / 1e3, "K"] : [v, ""];
  return `$${n >= 100 || unit === "" ? n.toFixed(0) : String(Math.round(n * 10) / 10)}${unit}`;
}
export function age(minutes: number): string {
  if (minutes < 60) return `${String(Math.round(minutes))} m`;
  if (minutes < 2_880) return `${String(Math.round(minutes / 60))} h`;
  return `${String(Math.round(minutes / 1_440))} d`;
}
