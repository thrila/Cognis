// The pool picker (checklist section 5): from CoinGecko's top Solana pools, the 8-10 a tape
// records. Pure: candidates in, a ranked choice out.
//
// - Constant-product pools only: the shadow pool and fill model are x*y=k (mvp-spec "Shadow
//   pool and fill model"), so a concentrated-liquidity or bin pool would be priced wrongly.
// - Quoted in SOL or USDC, so every bar has a USD value, and at least one in SOL so each frame
//   has a SOL price.
// - Deep enough that the reserves mean something, one pool per base token for variety.
// - Busiest first while the month's estimated credits fit the budget (MN-TR-4): each trade
//   costs about three stream messages (trade, 1 s candle, pool stats) at 0.1 credit each.

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * CoinGecko dex ids whose pools are constant-product, with the fee to use when the API gives
 * none. PROVISIONAL: read from the dexes' own docs, not checked against every pool; a pool with
 * a fee of its own (pool_fee_percentage) uses that.
 */
export const CPMM_DEXES: Readonly<Record<string, number | null>> = {
  // Raydium AMM v4: 0.25% per swap.
  raydium: 25,
  // PumpSwap: CoinGecko reports no fee; the recorder fills it from pump.fun's schedule
  // (src/recorder/pumpswap.ts), and a pool whose fee it cannot state exactly is not taken.
  pumpswap: null,
};

export const MIN_POOLS = 8;
export const MAX_POOLS = 10;
export const MIN_RESERVE_USD = 50_000;
/** Tenths of a credit per trade: trade + candle + pool stats messages. */
export const TENTHS_PER_TRADE = 3n;
const DAYS_PER_MONTH = 30n;

/** How a pool is named: its tokens' symbols and its CoinGecko DEX id (MN-TR-8). */
export interface PoolName {
  readonly base: string;
  readonly quote: string;
  readonly dex: string;
}

const nameText = (s: string): boolean => s.length >= 1 && s.length <= 100;

/** The pool's name, or null when a part is empty or too long to store: no name beats a broken one. */
export const nameOf = (c: Pick<Candidate, "baseSymbol" | "quoteSymbol" | "dex">): PoolName | null =>
  nameText(c.baseSymbol) && nameText(c.quoteSymbol) && nameText(c.dex) ? { base: c.baseSymbol, quote: c.quoteSymbol, dex: c.dex } : null;

export interface Candidate {
  readonly address: string;
  readonly dex: string;
  readonly baseSymbol: string;
  readonly quoteSymbol: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly baseDecimals: number;
  readonly quoteDecimals: number;
  /** Whole USD, rounded down. */
  readonly reserveUsd: number;
  readonly trades24h: number;
  /** From the API; null when it gave none. */
  readonly feeBps: number | null;
}

export interface Picked {
  readonly address: string;
  readonly baseDecimals: number;
  readonly quoteDecimals: number;
  readonly feeBps: number;
  readonly quoteIsSol: boolean;
  readonly name: PoolName | null;
  /** Estimated tenths of a credit per month. */
  readonly monthlyTenths: bigint;
}

export type PickResult =
  | { kind: "picked"; pools: Picked[]; monthlyTenths: bigint; short: boolean }
  /** Nothing quoted in SOL fits: frames would have no SOL price. */
  | { kind: "no_sol_pool" };

const feeOf = (c: Candidate): number | null => {
  if (!Object.hasOwn(CPMM_DEXES, c.dex)) return null;
  const fee = c.feeBps ?? CPMM_DEXES[c.dex] ?? null;
  return fee !== null && Number.isInteger(fee) && fee >= 0 && fee < 10_000 ? fee : null;
};

export const monthlyTenthsOf = (trades24h: number): bigint => BigInt(Math.max(0, Math.floor(trades24h))) * TENTHS_PER_TRADE * DAYS_PER_MONTH;

export function pickPools(candidates: readonly Candidate[], monthlyBudgetTenths: bigint, max = MAX_POOLS): PickResult {
  const eligible = candidates
    .map((c) => ({ c, fee: feeOf(c) }))
    .filter(({ c, fee }) => fee !== null && (c.quoteMint === WSOL_MINT || c.quoteMint === USDC_MINT) && c.baseMint !== c.quoteMint && c.reserveUsd >= MIN_RESERVE_USD && c.trades24h > 0)
    // Busiest first; the address breaks ties so the same input always gives the same tape.
    .sort((a, b) => b.c.trades24h - a.c.trades24h || (a.c.address < b.c.address ? -1 : a.c.address > b.c.address ? 1 : 0));

  const pools: Picked[] = [];
  const bases = new Set<string>();
  const seen = new Set<string>();
  let spent = 0n;
  const take = (c: Candidate, fee: number): void => {
    const cost = monthlyTenthsOf(c.trades24h);
    if (pools.length >= max || seen.has(c.address) || bases.has(c.baseMint) || spent + cost > monthlyBudgetTenths) return;
    pools.push({ address: c.address, baseDecimals: c.baseDecimals, quoteDecimals: c.quoteDecimals, feeBps: fee, quoteIsSol: c.quoteMint === WSOL_MINT, name: nameOf(c), monthlyTenths: cost });
    bases.add(c.baseMint);
    seen.add(c.address);
    spent += cost;
  };

  // The busiest SOL-quoted pool that fits goes in first, so the SOL price is never crowded out.
  const sol = eligible.find(({ c }) => c.quoteMint === WSOL_MINT && monthlyTenthsOf(c.trades24h) <= monthlyBudgetTenths);
  if (sol === undefined || sol.fee === null) return { kind: "no_sol_pool" };
  take(sol.c, sol.fee);
  for (const { c, fee } of eligible) if (fee !== null) take(c, fee);
  return { kind: "picked", pools, monthlyTenths: spent, short: pools.length < MIN_POOLS };
}
