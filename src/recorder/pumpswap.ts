import { USDC_MINT, WSOL_MINT } from "../core/pool-picker.js";
import type { Fraction } from "../model/decimal.js";
import { findProgramAddress, keyBytes, type Sha256 } from "../model/solana-pda.js";

// PumpSwap's swap fee, which CoinGecko does not report for its pools.
//
// Source: pump.fun/docs/fees, read 2026-12-12. A pool made when a coin graduates from the
// bonding curve (the "canonical" pool) charges a total fee set by the coin's market cap in its
// quote token; any other PumpSwap pool charges a flat 0.30%. Market cap is price times supply,
// which is CoinGecko's fdv_usd, so in quote units it is fdv_usd / quote_token_price_usd.
//
// The fee moves as the market cap crosses tiers; a tape keeps the fee its pool had when it was
// picked. Tiers whose total is not a whole number of bps (half-bps, such as 0.525%) are
// refused, as the picker refuses any fee it cannot state exactly.

const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PUMP_AMM_PROGRAM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";

/** Total fee in thousandths of a percent (1250 = 1.250%) below each market cap bound; null bound = and up. */
type Tier = readonly [upTo: number | null, milliPct: number];

export const SOL_TIERS: readonly Tier[] = [
  [420, 1250], [1470, 1200], [2460, 1150], [3440, 1100], [4420, 1050], [9820, 1000],
  [14740, 950], [19650, 900], [24560, 850], [29470, 800], [34380, 750], [39300, 700],
  [44210, 650], [49120, 600], [54030, 550], [58940, 525], [63860, 500], [68770, 475],
  [73681, 450], [78590, 425], [83500, 400], [88400, 375], [93330, 350], [98240, 325],
  [null, 300],
];

export const USDC_TIERS: readonly Tier[] = [
  [59_000, 1250], [300_000, 1200], [500_000, 1150], [700_000, 1100], [900_000, 1050],
  [2_000_000, 1000], [3_000_000, 950], [4_000_000, 900], [5_000_000, 850], [6_000_000, 800],
  [7_000_000, 750], [8_000_000, 700], [9_000_000, 650], [10_000_000, 600], [11_000_000, 550],
  [12_000_000, 530], [13_000_000, 500], [14_000_000, 480], [15_000_000, 450], [16_000_000, 430],
  [17_000_000, 400], [18_000_000, 380], [19_000_000, 350], [20_000_000, 330], [null, 300],
];

/** A non-canonical pool's flat fee. */
export const OTHER_POOL_BPS = 30;

/** The tier fee for a market cap in quote units; null for a half-bps tier. */
export function tierFeeBps(tiers: readonly Tier[], marketCap: Fraction): number | null {
  if (marketCap.den <= 0n || marketCap.num < 0n) return null;
  for (const [upTo, milliPct] of tiers) {
    if (upTo !== null && marketCap.num >= BigInt(upTo) * marketCap.den) continue;
    return milliPct % 10 === 0 ? milliPct / 10 : null;
  }
  return null;
}

/** The pool a coin graduates into: PumpSwap pool index 0, created by the bonding curve's pool authority. */
export async function canonicalPool(baseMint: string, quoteMint: string, sha256: Sha256): Promise<string | null> {
  const base = keyBytes(baseMint);
  const quote = keyBytes(quoteMint);
  if (base === null || quote === null) return null;
  const authority = await findProgramAddress([new TextEncoder().encode("pool-authority"), base], PUMP_PROGRAM, sha256);
  const creator = authority === null ? null : keyBytes(authority);
  if (creator === null) return null;
  return findProgramAddress([new TextEncoder().encode("pool"), Uint8Array.of(0, 0), creator, base, quote], PUMP_AMM_PROGRAM, sha256);
}

export interface PumpPool {
  readonly address: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  /** fdv_usd / quote_token_price_usd: the market cap in quote units. */
  readonly marketCap: Fraction | null;
}

/** The pool's total fee in bps, or null when it cannot be stated exactly. */
export async function pumpswapFeeBps(p: PumpPool, sha256: Sha256): Promise<number | null> {
  const canonical = await canonicalPool(p.baseMint, p.quoteMint, sha256);
  if (canonical === null) return null;
  if (canonical !== p.address) return OTHER_POOL_BPS;
  if (p.marketCap === null) return null;
  if (p.quoteMint === WSOL_MINT) return tierFeeBps(SOL_TIERS, p.marketCap);
  if (p.quoteMint === USDC_MINT) return tierFeeBps(USDC_TIERS, p.marketCap);
  // Custom pairs may carry their own creator fee: not knowable from CoinGecko.
  return null;
}
