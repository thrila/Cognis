// Cross-pool edge and market-making quotes from live DEX pool readings (SPEC.md "Pool signals
// (Meteora and Raydium)"). Prices and basis points here are signals, worked out in double
// precision and rounded to whole basis points. Nothing here sizes or settles a trade, and
// nothing here places one.

/** An open venue id: any pool adapter can contribute readings without touching this maths. */
export type PoolVenue = string;
export type PoolKind = "dlmm" | "clmm" | "amm" | "cpmm";

/** One pool's reading of a pair, normalised so price is always quote per base. */
export interface PoolQuote {
  readonly venue: PoolVenue;
  readonly pool: string;
  readonly kind: PoolKind;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly baseSymbol: string;
  readonly quoteSymbol: string;
  readonly price: number;
  /** One side's stated fee, whole basis points. */
  readonly feeBps: number;
  readonly liquidityUsd: number;
  readonly volume24hUsd: number;
  /** DLMM bin step; null for other pools. */
  readonly binStep: number | null;
}

/** Buying the base on `buy` and selling it on `sell`, as the pools' own prices and fees say. */
export interface CrossEdge {
  readonly buy: PoolQuote;
  readonly sell: PoolQuote;
  readonly grossBps: number;
  readonly feeBps: number;
  readonly netBps: number;
  readonly profitable: boolean;
}

export const MAX_FEE_BPS = 10_000;
export const MAX_EDGES = 10;

/** A reading can be used only if every number in it is finite and in range; a bad pool is left out, not guessed at. */
export function isUsable(p: PoolQuote): boolean {
  return (
    Number.isFinite(p.price) &&
    p.price > 0 &&
    Number.isInteger(p.feeBps) &&
    p.feeBps >= 0 &&
    p.feeBps <= MAX_FEE_BPS &&
    Number.isFinite(p.liquidityUsd) &&
    p.liquidityUsd >= 0 &&
    Number.isFinite(p.volume24hUsd) &&
    p.volume24hUsd >= 0
  );
}

/** Usable pools, one per venue and pool address (a repeated reading is the same pool). */
function distinctUsable(pools: readonly PoolQuote[]): PoolQuote[] {
  const seen = new Map<string, Set<string>>();
  const out: PoolQuote[] = [];
  for (const p of pools) {
    if (!isUsable(p)) continue;
    let poolsAtVenue = seen.get(p.venue);
    if (poolsAtVenue === undefined) {
      poolsAtVenue = new Set();
      seen.set(p.venue, poolsAtVenue);
    }
    if (poolsAtVenue.has(p.pool)) continue;
    poolsAtVenue.add(p.pool);
    out.push(p);
  }
  return out;
}

/** A rounded basis-point count, capped at the safe-integer range so it stays exact. */
function bpsOf(ratio: number): number {
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round((ratio - 1) * 10_000));
}

/**
 * The liquidity-weighted price across usable pools; an equal-weighted one when every pool has
 * no liquidity figure. Null when there is no usable pool. A weighted mean never leaves the
 * range of its inputs. Weights are scaled by the largest liquidity so their sum cannot
 * overflow, and the running mean is clamped to the inputs' range against rounding.
 */
export function fairPrice(pools: readonly PoolQuote[]): number | null {
  const usable = distinctUsable(pools);
  if (usable.length === 0) return null;
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  let deepest = 0;
  for (const p of usable) {
    if (p.price < min) min = p.price;
    if (p.price > max) max = p.price;
    if (p.liquidityUsd > deepest) deepest = p.liquidityUsd;
  }
  let mean = 0;
  if (deepest > 0) {
    let weight = 0;
    for (const p of usable) {
      const w = p.liquidityUsd / deepest;
      if (w === 0) continue;
      weight += w;
      mean += (p.price - mean) * (w / weight);
    }
  } else {
    let count = 0;
    for (const p of usable) {
      count += 1;
      mean += (p.price - mean) / count;
    }
  }
  return Math.min(max, Math.max(min, mean));
}

/** How far a pool's price sits above (+ bps) or below (- bps) the fair price. */
export function deviationBps(price: number, fair: number): number | null {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(fair) || fair <= 0) return null;
  return bpsOf(price / fair);
}

const byId = (a: PoolQuote, b: PoolQuote): number => (a.pool < b.pool ? -1 : a.pool > b.pool ? 1 : a.venue < b.venue ? -1 : a.venue > b.venue ? 1 : 0);

/**
 * The best crosses between two different pools, biggest net edge first. Gross is how much
 * dearer the sell pool is than the buy pool, in whole basis points; the fee is both pools'
 * stated fee added together; net = gross - fee and is profitable only when above zero.
 * Slippage, price impact, dynamic fees and network costs are not in it.
 */
export function crossEdges(pools: readonly PoolQuote[], keep = 5): CrossEdge[] {
  const usable = distinctUsable(pools);
  const out: CrossEdge[] = [];
  for (const buy of usable) {
    for (const sell of usable) {
      if (buy === sell) continue;
      const grossBps = bpsOf(sell.price / buy.price);
      const feeBps = buy.feeBps + sell.feeBps;
      const netBps = grossBps - feeBps;
      out.push({ buy, sell, grossBps, feeBps, netBps, profitable: netBps > 0 });
    }
  }
  out.sort((a, b) => b.netBps - a.netBps || b.grossBps - a.grossBps || byId(a.buy, b.buy) || byId(a.sell, b.sell));
  return out.slice(0, keep > 0 ? Math.max(1, Math.min(MAX_EDGES, Math.trunc(keep))) : 0);
}

/** A symmetric two-sided quote around a fair price: bid below it, ask above it, by `halfSpreadBps`. */
export function quoteAround(fair: number, halfSpreadBps: number): { bid: number; ask: number } | null {
  if (!Number.isFinite(fair) || fair <= 0) return null;
  if (!Number.isFinite(halfSpreadBps) || halfSpreadBps <= 0 || halfSpreadBps > 5_000) return null;
  const move = halfSpreadBps / 10_000;
  const bid = Math.max(0, fair * (1 - move));
  const ask = Math.min(Number.MAX_VALUE, fair * (1 + move));
  return { bid: Math.min(fair, bid), ask: Math.max(fair, ask) };
}
