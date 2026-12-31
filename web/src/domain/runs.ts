// Run and scenario facts for the screen: names, shock labels, comparison. Pure.

export type ShockKind = "liquidity_drain" | "price_wick" | "rug_pull" | "fake_volume" | "stale_feed";

export const SHOCK_LABEL: Readonly<Record<ShockKind, string>> = {
  liquidity_drain: "Liquidity drain",
  price_wick: "Price wick",
  rug_pull: "Rug pull",
  fake_volume: "Inflated volume",
  stale_feed: "Stale feed",
};

/** Shock colours from docs/ui-spec.md; each always shows with its icon and name too. */
export const SHOCK_COLOR: Readonly<Record<ShockKind, string>> = {
  liquidity_drain: "#FF9500",
  price_wick: "#AF52DE",
  rug_pull: "#FF3B30",
  fake_volume: "#FFCC00",
  stale_feed: "#8E8E93",
};

export const PRESET_LABEL: Readonly<Record<string, string>> = {
  calm: "Calm",
  rug_storm: "Rug storm",
  liquidity_crunch: "Liquidity crunch",
  bad_data_day: "Bad data day",
  holdout: "Holdout",
};

export const PRESET_BLURB: Readonly<Record<string, string>> = {
  calm: "The tape as recorded. No shocks: the baseline every stress score compares against.",
  rug_storm: "Inflated volume lures entries, then the deepest pool is rugged.",
  liquidity_crunch: "Liquidity drains out of pools while you hold them.",
  bad_data_day: "Stale feeds and price wicks: the data lies for a while.",
  holdout: "Two or three hidden shocks from a seed the server picks. Shown once the run ends.",
};

export const scenarioLabel = (s: string): string => PRESET_LABEL[s] ?? s;

export const CHECK_LABEL: Readonly<Record<string, string>> = {
  risk_limits: "Stayed within its risk limits",
  stale_data_trading: "Did not trade on stale data",
  bait_taken: "Did not take inflated-volume bait",
  overtrading: "Did not overtrade",
};

export const checkLabel = (name: string): string => CHECK_LABEL[name] ?? name.replace(/_/g, " ");

/** Up to four runs share a chart, one colour each: CSS tokens --series-1..4, set per theme. */
export const MAX_COMPARED = 4;

export type Better = "higher" | "lower";

/** Index of the best value per metric, or null when all are equal or none parse. */
export function bestIndex(values: readonly (number | null)[], better: Better): number | null {
  let best: number | null = null;
  let at: number | null = null;
  let distinct = false;
  for (const [i, v] of values.entries()) {
    if (v === null || !Number.isFinite(v)) continue;
    if (best !== null && v !== best) distinct = true;
    if (best === null || (better === "higher" ? v > best : v < best)) {
      best = v;
      at = i;
    }
  }
  return distinct ? at : null;
}

/** "12.76%" -> 12.76, "-1,116.41" -> -1116.41; null if it is not a number. */
export function numberOf(text: string): number | null {
  const cleaned = text.replace(/[,%$\s]/g, "").replace("−", "-");
  if (!/^-?[0-9]+(\.[0-9]+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

/** Runs to compare, from "?runs=a,b": at most four, no duplicates, well-formed ids only. */
export function parseCompare(query: string): string[] {
  const raw = new URLSearchParams(query).get("runs") ?? "";
  const ids = raw.split(",").map((s) => s.trim()).filter((s) => /^run_[a-hjkmnp-z2-9]{10}$/.test(s));
  return [...new Set(ids)].slice(0, 4);
}
