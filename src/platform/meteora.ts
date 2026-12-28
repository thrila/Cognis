import { z } from "zod";
import type { PoolQuote } from "../core/pool-edge.js";
import { PoolFeedError, POOL_FEED_TIMEOUT_MS, type PoolFetch } from "./pool-feed.js";

// Meteora DLMM Data API (https://dlmm.datapi.meteora.ag, docs.meteora.ag 2026-12-28). It
// returns pool state and OHLCV; this client only reads pool state for a token pair. Read only:
// no key, no wallet, nothing here can place a trade.

export const METEORA_API = "https://dlmm.datapi.meteora.ag";
/** Pools asked for per orientation; the API's page maximum is 1000 and its rate limit 30 a second. */
export const METEORA_LIMIT = 25;

export interface MeteoraClient {
  /** Pools holding both mints, in either order, as quote per base, deepest first. */
  pools(base: string, quote: string, limit?: number): Promise<PoolQuote[]>;
}

const Token = z.object({
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  symbol: z.string().max(30),
  decimals: z.number().int().min(0).max(18),
});
const Pool = z.object({
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  token_x: Token,
  token_y: Token,
  current_price: z.number().positive().finite(),
  tvl: z.number().min(0).finite(),
  pool_config: z.object({ bin_step: z.number().int().min(0).max(10_000), base_fee_pct: z.number().min(0).max(100).finite() }),
  volume: z.object({ "24h": z.number().min(0).finite() }),
  is_blacklisted: z.boolean().optional(),
});
const List = z.object({ data: z.array(z.unknown()).max(1_000) });

export function newMeteora(fetchFn: PoolFetch): MeteoraClient {
  const list = async (a: string, b: string, n: number): Promise<unknown[]> => {
    const query = new URLSearchParams({ page_size: String(n), sort_by: "tvl:desc", filter_by: `token_x=${a} && token_y=${b}` });
    const res = await fetchFn(`${METEORA_API}/pools?${query.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(POOL_FEED_TIMEOUT_MS),
    });
    const body = List.safeParse(await res.json().catch(() => null));
    if (res.status !== 200 || !body.success) throw new PoolFeedError(`Meteora answered ${String(res.status)}`);
    return body.data.data;
  };

  return {
    pools: async (base, quote, limit = METEORA_LIMIT) => {
      const n = Math.max(1, Math.min(METEORA_LIMIT, Math.trunc(limit)));
      // Pools list the pair either way round (SOL-USDC and USDC-SOL both exist).
      const [forward, reverse] = await Promise.all([list(base, quote, n), list(quote, base, n)]);
      const seen = new Set<string>();
      const out: PoolQuote[] = [];
      for (const raw of [...forward, ...reverse]) {
        const p = Pool.safeParse(raw);
        if (!p.success || p.data.is_blacklisted === true || seen.has(p.data.address)) continue;
        const x = p.data.token_x;
        const y = p.data.token_y;
        let price: number;
        let baseSymbol: string;
        let quoteSymbol: string;
        if (x.address === base && y.address === quote) {
          price = p.data.current_price;
          baseSymbol = x.symbol;
          quoteSymbol = y.symbol;
        } else if (y.address === base && x.address === quote) {
          price = 1 / p.data.current_price;
          baseSymbol = y.symbol;
          quoteSymbol = x.symbol;
        } else continue;
        seen.add(p.data.address);
        out.push({
          venue: "meteora",
          pool: p.data.address,
          kind: "dlmm",
          baseMint: base,
          quoteMint: quote,
          baseSymbol,
          quoteSymbol,
          price,
          // base_fee_pct is a percent (0.04 means 0.04% = 4 bps).
          feeBps: Math.round(p.data.pool_config.base_fee_pct * 100),
          liquidityUsd: p.data.tvl,
          volume24hUsd: p.data.volume["24h"],
          binStep: p.data.pool_config.bin_step,
        });
      }
      return out.sort((a, b) => b.liquidityUsd - a.liquidityUsd || (a.pool < b.pool ? -1 : a.pool > b.pool ? 1 : 0)).slice(0, n);
    },
  };
}
