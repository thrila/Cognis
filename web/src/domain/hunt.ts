import type { Hunt } from "../api/schemas.js";

// A token strategy as the pages show it: the words for each filter and exit, and where a trial
// stands. The server owns every rule.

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
  file: "Not picked by the file",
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

const EXIT_WORDS: Record<string, string> = { signal: "The file asked", stop: "Stop", target: "Target", trailing: "Trailing stop", time: "Time up", no_price: "No buyers", loss_limit: "Loss limit", requested: "You stopped it", kept: "You kept it" };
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
