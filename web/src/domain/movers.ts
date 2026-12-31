import type { LiveStat } from "../platform/live.js";
import { pctText } from "./prices.js";

// What stands out across the markets right now, in the order asked for.

export const SORTS = [
  { value: "moved", label: "Biggest moves" },
  { value: "volume", label: "Most traded" },
  { value: "funding", label: "Funding" },
  { value: "open", label: "Open interest" },
  { value: "name", label: "A to Z" },
] as const;
export type Sort = (typeof SORTS)[number]["value"];

const weight = (s: LiveStat | undefined, by: Exclude<Sort, "name">): number => {
  if (s === undefined) return -1;
  if (by === "volume") return s.volumeUsd;
  if (by === "open") return s.openUsd;
  // Both ways matter: a fall is a move, and shorts paying is as telling as longs paying.
  return by === "moved" ? Math.abs(s.change ?? 0) : Math.abs(s.funding);
};
/** The markets in that order; ones with no numbers last, ties by name. */
export const sorted = <T extends { readonly symbol: string }>(all: readonly T[], stats: ReadonlyMap<string, LiveStat>, by: Sort): readonly T[] => {
  const name = (a: T, b: T): number => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0);
  return [...all].sort((a, b) => (by === "name" ? name(a, b) : weight(stats.get(b.symbol), by) - weight(stats.get(a.symbol), by) || name(a, b)));
};

export const fundingText = (v: number): string => `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(4)}%`;

export interface Reading {
  readonly symbol: string;
  readonly what: string;
  readonly value: string;
  readonly good: boolean | null;
}
/** Traded less than this in a day, a market's numbers say little. */
const THIN = 100_000;
/** What to look at first: the strongest, the weakest and the most crowded market of those really traded. */
export function readings(stats: ReadonlyMap<string, LiveStat>): readonly Reading[] {
  const real = [...stats].filter(([, s]) => s.volumeUsd >= THIN).map(([symbol, s]) => ({ symbol, ...s }));
  const top = (rank: (s: (typeof real)[number]) => number): (typeof real)[number] | undefined => real.reduce<(typeof real)[number] | undefined>((best, s) => (best === undefined || rank(s) > rank(best) ? s : best), undefined);
  const up = top((s) => s.change ?? -Infinity);
  const down = top((s) => -(s.change ?? Infinity));
  const crowded = top((s) => Math.abs(s.funding));
  return [
    ...(up?.change != null && up.change > 0 ? [{ symbol: up.symbol, what: "Up most today", value: pctText(up.change), good: true }] : []),
    ...(down?.change != null && down.change < 0 ? [{ symbol: down.symbol, what: "Down most today", value: pctText(down.change), good: false }] : []),
    ...(crowded !== undefined && crowded.funding !== 0 ? [{ symbol: crowded.symbol, what: crowded.funding > 0 ? "Longs pay most, every 8h" : "Shorts pay most, every 8h", value: fundingText(Math.abs(crowded.funding)), good: null }] : []),
  ];
}
