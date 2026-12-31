import type { Hunt, HuntSpec } from "../api/schemas.js";
import { shortUsd } from "./hunt.js";

// The venues a strategy can be built for, and where each one's pages are. A Pump.fun strategy
// is called a token hunt in the API; people only ever see a strategy on Pump.fun.

export const TRADED = ["garuda", "pumpfun", "phoenix"] as const;
export type Traded = (typeof TRADED)[number];
export const VENUE_NAME: Record<Traded, string> = { garuda: "Garuda", pumpfun: "Pump.fun", phoenix: "Phoenix" };

const param = (search: string, name: string): string | null => new URLSearchParams(search).get(name);
export const venueIn = (search: string): Traded => TRADED.find((v) => v === param(search, "venue")) ?? "garuda";
/** The account a new strategy is first tested on. */
export const firstProgram = (v: Traded): string => (v === "phoenix" ? "phoenix" : "squire");
export const newStrategy = (v: Traded, from?: string): string => `/app/playbooks/new?venue=${v}${from === undefined ? "" : `&from=${from}`}`;
export const strategyPath = (id: string): string => `/app/playbooks/${id}`;
/** One asset's page: a market by its symbol, a token by its address. */
export const marketPath = (a: { readonly kind: string; readonly ref: string }): string => `/app/markets/${encodeURIComponent(a.ref)}`;
export const isToken = (ref: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ref);
export const onPumpfun = (id: string): boolean => id.startsWith("hunt_");

/** Said where an account would be connected, on a server that cannot keep one. */
export const ACCOUNTS_CLOSED = "Connecting your own account is not open yet. Paper trading works without it.";

/** Where a page that moved lives now, or null. */
export function movedTo(path: string): string | null {
  if (path === "/app/agents") return "/app/connect";
  if (path === "/app/garuda") return "/app/venues";
  if (path === "/app/assets" || path === "/app/data") return "/app/markets";
  if (path === "/app/pools") return "/app/markets?show=pools";
  if (path === "/app/hunts") return "/app/venues?venue=pumpfun";
  if (path === "/app/hunts/new") return newStrategy("pumpfun");
  return path.startsWith("/app/hunts/") ? strategyPath(path.slice("/app/hunts/".length)) : null;
}

/** What it buys: in the file's own words, or for an older setup "Buys tokens up to 24 h old with $10K+ liquidity". */
export function pumpWords(file: Pick<Hunt["file"], "about" | "older">, h: Pick<HuntSpec, "filters" | "follow">): string {
  if (h.follow !== undefined) return `Copies ${h.follow.wallet.slice(0, 4)}…${h.follow.wallet.slice(-4)}`;
  if (!file.older && file.about !== "") return file.about;
  const m = h.filters.max_age_min;
  const old = m < 60 ? `${String(m)} min` : m < 2_880 ? `${String(Math.round(m / 60))} h` : `${String(Math.round(m / 1_440))} days`;
  return `Buys tokens up to ${old} old with ${shortUsd(h.filters.min_liquidity_usd)}+ liquidity`;
}

export type PumpStep = "build" | "paper" | "live";
/** Steps behind it, the one it is on, and what to do. Nothing is offered live before its trial has passed. */
export function pumpStanding(h: Pick<Hunt, "mode" | "status" | "trial" | "live_open">): { done: readonly PumpStep[]; next: PumpStep | null; words: string } {
  if (h.mode === "live") return { done: ["build", "paper", "live"], next: null, words: h.status === "stopped" ? "Stopped" : "Trading live" };
  if (h.trial?.passed === true) return { done: ["build", "paper"], next: "live", words: h.live_open ? "Take it live" : "Passed on paper" };
  return { done: ["build"], next: "paper", words: h.status === "stopped" ? "Stopped" : "On paper" };
}
