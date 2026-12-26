import type { Edge } from "./sizing.js";

// The leaderboard's order (SPEC.md "Leaderboard"). A result is ranked by how hard it is to
// explain by luck, not by its size: Sharpe per trade times the root of the trade count (a
// t-score), less what the best of `plays` worthless tries would be expected to score.

export function rankScore(edge: Pick<Edge, "trades" | "sharpe">, plays: number): number {
  const t = edge.sharpe * Math.sqrt(Math.max(0, edge.trades));
  return t - Math.sqrt(2 * Math.log(Math.max(1, plays)));
}
