import { z } from "zod";
import type { PoolKind, PoolQuote } from "../core/pool-edge.js";
import { PoolFeedError, POOL_FEED_TIMEOUT_MS, type PoolFetch } from "./pool-feed.js";

// Raydium v3 API (https://api-v3.raydium.io, 2026-12-28): pools holding two mints, with the
// pool's price, fee rate and TVL. Read only: nothing here can sign or place a trade.

export const RAYDIUM_API = "https://api-v3.raydium.io";
export const RAYDIUM_LIMIT = 25;

export interface RaydiumClient {
  /** Pools holding both mints, in either order, as quote per base, deepest first. */
  pools(base: string, quote: string, limit?: number): Promise<PoolQuote[]>;
}

const Token = z.object({
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  symbol: z.string().max(30),
  decimals: z.number().int().min(0).max(18),
});
const Pool = z.object({
  id: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  type: z.string().max(30),
  mintA: Token,
  mintB: Token,
  price: z.number().positive().finite(),
  feeRate: z.number().min(0).max(1).finite(),
  tvl: z.number().min(0).finite(),
  day: z.object({ volume: z.number().min(0).finite() }).optional(),
});
const Body = z.object({ success: z.boolean(), data: z.object({ data: z.array(z.unknown()).max(100) }).nullish() });

/** Raydium's own pool types; anything else is left out rather than guessed at. */
const KINDS: Readonly<Record<string, PoolKind>> = { Concentrated: "clmm", Standard: "amm", CPMM: "cpmm" };

export function newRaydium(fetchFn: PoolFetch): RaydiumClient {
  return {
    pools: async (base, quote, limit = RAYDIUM_LIMIT) => {
      const n = Math.max(1, Math.min(RAYDIUM_LIMIT, Math.trunc(limit)));
      const query = new URLSearchParams({
        mint1: base,
        mint2: quote,
        poolType: "all",
        poolSortField: "default",
        sortType: "desc",
        pageSize: String(n),
        page: "1",
      });
      const res = await fetchFn(`${RAYDIUM_API}/pools/info/mint?${query.toString()}`, {
        method: "GET",
        headers: { accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(POOL_FEED_TIMEOUT_MS),
      });
      const body = Body.safeParse(await res.json().catch(() => null));
      if (res.status !== 200 || !body.success || !body.data.success) throw new PoolFeedError(`Raydium answered ${String(res.status)}`);
      const rows = body.data.data?.data ?? [];
      const out: PoolQuote[] = [];
      for (const raw of rows) {
        const p = Pool.safeParse(raw);
        if (!p.success) continue;
        const kind = KINDS[p.data.type];
        if (kind === undefined) continue;
        const a = p.data.mintA;
        const b = p.data.mintB;
        let price: number;
        let baseSymbol: string;
        let quoteSymbol: string;
        if (a.address === base && b.address === quote) {
          price = p.data.price;
          baseSymbol = a.symbol;
          quoteSymbol = b.symbol;
        } else if (b.address === base && a.address === quote) {
          price = 1 / p.data.price;
          baseSymbol = b.symbol;
          quoteSymbol = a.symbol;
        } else continue;
        out.push({
          venue: "raydium",
          pool: p.data.id,
          kind,
          baseMint: base,
          quoteMint: quote,
          baseSymbol,
          quoteSymbol,
          price,
          // feeRate is a fraction of the amount (0.0004 means 4 bps).
          feeBps: Math.round(p.data.feeRate * 10_000),
          liquidityUsd: p.data.tvl,
          volume24hUsd: p.data.day?.volume ?? 0,
          binStep: null,
        });
      }
      return out.sort((x, y) => y.liquidityUsd - x.liquidityUsd || (x.pool < y.pool ? -1 : x.pool > y.pool ? 1 : 0)).slice(0, n);
    },
  };
}
