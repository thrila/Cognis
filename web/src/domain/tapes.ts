// Display rules for the tape catalog (/tapes). Pure: values from /api/v1/tapes and
// /api/v1/pools in, text out.

/** How much market a tape holds: its frames, one per tick, from tick 0 to `lastTick`. */
export function tapeLength(lastTick: number | null, tickSeconds: number): string {
  if (lastTick === null || lastTick < 0) return "no frames yet";
  const total = (lastTick + 1) * tickSeconds;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${String(h)} h ${String(m)} min`;
  if (m > 0) return s === 0 ? `${String(m)} min` : `${String(m)} min ${String(s)} s`;
  return `${String(s)} s`;
}

/**
 * A synthetic tape starts at time 0: it was generated, not recorded, so it has no wall-clock
 * start to show.
 */
export const isSynthetic = (startedAt: number): boolean => startedAt <= 0;

export type PoolStatus = { kind: "ended" } | { kind: "fresh" } | { kind: "stale"; seconds: number };

/**
 * Staleness only means something while a tape is still recording. On a finished tape the last
 * frame is history, so every pool on it reads as ended, however old its last trade.
 */
export function poolStatus(tapeStatus: "recording" | "done" | null, staleTicks: number, tickSeconds: number): PoolStatus {
  if (tapeStatus !== "recording") return { kind: "ended" };
  return staleTicks > 0 ? { kind: "stale", seconds: staleTicks * tickSeconds } : { kind: "fresh" };
}

/** GeckoTerminal's page for a Solana pool: the API gives addresses, not pair names. */
export const poolPage = (address: string): string => `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(address)}`;

/**
 * Seconds a finished tape ran for but holds no frames for: wall-clock time from start to end,
 * less the seconds its frames cover. 0 for a synthetic tape, one still recording, or one whose
 * frames cover its whole run.
 */
export function missingSeconds(startedAt: number, endedAt: number | null, lastTick: number | null, tickSeconds: number): number {
  if (isSynthetic(startedAt) || endedAt === null) return 0;
  const ran = Math.floor((endedAt - startedAt) / 1000);
  const covered = lastTick === null ? 0 : (lastTick + 1) * tickSeconds;
  return Math.max(0, ran - covered);
}

/** "UOF / SOL" from a pool's stored symbols, or null when the tape stored none (MN-TR-8). */
export const pairLabel = (p: { readonly base_symbol: string | null; readonly quote_symbol: string | null }): string | null =>
  p.base_symbol === null || p.quote_symbol === null ? null : `${p.base_symbol} / ${p.quote_symbol}`;

const DEX_NAMES: Readonly<Record<string, string>> = { raydium: "Raydium", pumpswap: "PumpSwap" };

/** A CoinGecko DEX id as people write it; an id we have no name for is shown as it came. */
export const dexLabel = (id: string | null): string | null => (id === null ? null : (DEX_NAMES[id] ?? id));
