import { z } from "zod";
import { crossEdges, deviationBps, fairPrice, isUsable, quoteAround, type CrossEdge, type PoolKind, type PoolQuote, type PoolVenue } from "../core/pool-edge.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import type { Clock } from "../platform/clock.js";
import { feedReason } from "../platform/pool-feed.js";
import { newPoolAdapterRegistry, type PoolAdapter, type PoolAdapterRegistry } from "../platform/pool-adapters.js";

// Pool signals (SPEC.md "Pool signals (Meteora and Raydium)" and "Pool adapter library"): one
// call reads the pools every ready adapter shows for a token pair and says where the price
// differs, after the pools' stated fees,
// and what a symmetric market-making quote around the fair price looks like. Signals only:
// nothing here places, signs or sizes a trade.

export const MAX_POOLS_SHOWN = 12;
export const MAX_EDGES_SHOWN = 5;
const POOLS_ASKED = 12;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const baseWire = {
  base: z.string().describe("mint address of the token being priced, e.g. So11111111111111111111111111111111111111112 (wrapped SOL)"),
  quote: z.string().describe("mint address of the token it is priced in, e.g. EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v (USDC)"),
  min_liquidity_usd: z.number().optional().describe("leave out pools holding less than this many dollars (default 10000)"),
  min_volume_24h_usd: z.number().optional().describe("leave out pools with less than this much 24h volume in dollars (default 1000; 0 includes pools with no trades)"),
  half_spread_bps: z.number().optional().describe("half the width of the market-making quote around the fair price, in basis points, 1 to 2000 (default 25)"),
};
export const PoolEdgeWire = z.strictObject(baseWire);

export const PoolEdgeInput = z
  .strictObject({
    base: z.string().regex(MINT, "a Solana token address"),
    quote: z.string().regex(MINT, "a Solana token address"),
    min_liquidity_usd: z.number().min(0).max(1e12).default(10_000),
    min_volume_24h_usd: z.number().min(0).max(1e12).default(1_000),
    half_spread_bps: z.number().min(1).max(2_000).default(25),
  })
  .refine((i) => i.base !== i.quote, { message: "base and quote must be two different mints", path: ["quote"] });

export interface ShownPool {
  readonly venue: PoolVenue;
  readonly pool: string;
  readonly kind: PoolKind;
  /** Quote per base, in whole tokens. */
  readonly price: number;
  readonly fee_bps: number;
  readonly liquidity_usd: number;
  readonly volume_24h_usd: number;
  readonly bin_step: number | null;
  readonly deviation_bps: number | null;
}

export interface ShownEdge {
  readonly buy: { readonly venue: PoolVenue; readonly pool: string };
  readonly sell: { readonly venue: PoolVenue; readonly pool: string };
  readonly gross_bps: number;
  readonly fee_bps: number;
  readonly net_bps: number;
  readonly profitable: boolean;
}

export interface PoolEdgeResult {
  readonly base: string;
  readonly quote: string;
  /** e.g. "SOL/USDC", from the deepest pool's own symbols. */
  readonly pair: string | null;
  /** UTC milliseconds. */
  readonly at: number;
  readonly pools: readonly ShownPool[];
  readonly fair_price: number | null;
  readonly mm_quote: { readonly half_spread_bps: number; readonly bid: number; readonly ask: number } | null;
  readonly edges: readonly ShownEdge[];
  /** A venue that did not answer, and why. The other venues are still used. */
  readonly unavailable: readonly { readonly venue: PoolVenue; readonly reason: string }[];
  readonly note: string;
}

export const POOL_EDGE_NOTE =
  "Signals only: these are each pool's last stated price and base fee. Slippage, price impact, dynamic fees and network costs are not counted, and nothing is traded or signed.";

export interface PoolSignalDeps {
  /** Every pool adapter, ready and planned. Only ready adapters are ever asked. */
  readonly adapters: readonly PoolAdapter[];
  readonly clock: Clock;
}

const shown = (e: CrossEdge): ShownEdge => ({
  buy: { venue: e.buy.venue, pool: e.buy.pool },
  sell: { venue: e.sell.venue, pool: e.sell.pool },
  gross_bps: e.grossBps,
  fee_bps: e.feeBps,
  net_bps: e.netBps,
  profitable: e.profitable,
});

export class PoolSignalService {
  private readonly adapters: PoolAdapterRegistry;

  constructor(private readonly d: PoolSignalDeps) {
    this.adapters = newPoolAdapterRegistry(d.adapters);
  }

  async edge(input: z.output<typeof PoolEdgeInput>): Promise<Result<PoolEdgeResult>> {
    const asked: readonly { venue: PoolVenue; pools: Promise<PoolQuote[]> }[] = this.adapters.ready().flatMap((a) =>
      a.pools === undefined ? [] : [{ venue: a.id, pools: a.pools(input.base, input.quote, POOLS_ASKED) }],
    );
    // One venue being down or slow must not hide the other; its reason is reported instead.
    const settled = await Promise.allSettled(asked.map((a) => a.pools));
    const unavailable: { venue: PoolVenue; reason: string }[] = [];
    const found: PoolQuote[] = [];
    for (const [i, s] of settled.entries()) {
      const venue = asked[i]?.venue;
      if (venue === undefined) continue;
      if (s.status === "fulfilled") found.push(...s.value);
      else unavailable.push({ venue, reason: feedReason(s.reason) });
    }
    const seen = new Set<string>();
    const usable: PoolQuote[] = [];
    for (const p of found) {
      if (!isUsable(p) || p.liquidityUsd < input.min_liquidity_usd || p.volume24hUsd < input.min_volume_24h_usd) continue;
      const key = `${p.venue}:${p.pool}`;
      if (seen.has(key)) continue;
      seen.add(key);
      usable.push(p);
    }
    const pools = usable
      .sort((a, b) => b.liquidityUsd - a.liquidityUsd || (a.venue < b.venue ? -1 : a.venue > b.venue ? 1 : a.pool < b.pool ? -1 : a.pool > b.pool ? 1 : 0))
      .slice(0, MAX_POOLS_SHOWN);
    if (pools.length === 0) {
      const why = unavailable.length === 0 ? "" : ` (${unavailable.map((u) => `${u.venue}: ${u.reason}`).join("; ")})`;
      const sources = this.adapters.ready().map((a) => a.label).join(" or ");
      return fail(
        appError("not_found", `no ${sources} pool holds both mints with at least $${String(input.min_liquidity_usd)} of liquidity and $${String(input.min_volume_24h_usd)} of 24h volume${why}`, {
          fix: "check both are Solana mint addresses and that a pool exists, or lower min_liquidity_usd or min_volume_24h_usd",
        }),
      );
    }
    const fair = fairPrice(pools);
    const quote = fair === null ? null : quoteAround(fair, input.half_spread_bps);
    const deepest = pools[0];
    return ok({
      base: input.base,
      quote: input.quote,
      pair: deepest === undefined ? null : `${deepest.baseSymbol}/${deepest.quoteSymbol}`,
      at: this.d.clock.now(),
      pools: pools.map((p) => ({
        venue: p.venue,
        pool: p.pool,
        kind: p.kind,
        price: p.price,
        fee_bps: p.feeBps,
        liquidity_usd: p.liquidityUsd,
        volume_24h_usd: p.volume24hUsd,
        bin_step: p.binStep,
        deviation_bps: fair === null ? null : deviationBps(p.price, fair),
      })),
      fair_price: fair,
      mm_quote: quote === null ? null : { half_spread_bps: input.half_spread_bps, bid: quote.bid, ask: quote.ask },
      edges: crossEdges(pools, MAX_EDGES_SHOWN).map(shown),
      unavailable,
      note: POOL_EDGE_NOTE,
    });
  }
}
