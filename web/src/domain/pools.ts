import type { Pool } from "../api/schemas.js";

/** The recorded pools an asset trades in, deepest first. Wrapped SOL is SOL. */
export function poolsOf(pools: readonly Pool[], symbol: string): Pool[] {
  const plain = (s: string | null): string => (s ?? "").trim().toUpperCase().replace(/^WSOL$/, "SOL").replace(/^\$/, "");
  const want = plain(symbol);
  return want === "" ? [] : pools.filter((p) => plain(p.base_symbol) === want || plain(p.quote_symbol) === want).sort((a, b) => Number(b.liquidity_usd) - Number(a.liquidity_usd));
}
