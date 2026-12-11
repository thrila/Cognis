import { Bps, PoolId, Ratio, TokenAmount } from "../model/units.js";
import type { Random } from "./random.js";
import type { TapeBar, TapeFrame } from "./tape.js";

// A synthetic tape for demos, the CLI and tests when no recorded tape is at hand. Reserves
// follow a random walk with occasional volume bursts; everything comes from the injected
// Random, so a seed always gives the same tape. Clearly not market data: the CLI labels it.

export const SYNTHETIC_POOLS = [
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
].map((p) => PoolId.parse(p));

// 200 USD per SOL = 200_000_000 micro-USDC per 1_000_000_000 lamports = 1/5 micro-USDC per lamport.
const SOL_USD = Ratio.parse({ num: 1n, den: 5n });

export function syntheticTape(random: Random, ticks: number, poolCount: number): TapeFrame[] {
  const pools = SYNTHETIC_POOLS.slice(0, Math.max(1, Math.min(poolCount, SYNTHETIC_POOLS.length)));
  const base = pools.map(() => BigInt(random.int(1_000, 50_000)) * 10n ** 9n);
  const quote = pools.map(() => BigInt(random.int(1_000, 50_000)) * 10n ** 9n);
  const volume = pools.map(() => BigInt(random.int(1_000, 20_000)));
  const frames: TapeFrame[] = [];
  for (let t = 0; t < ticks; t += 1) {
    const bars = pools.map((pool, i): TapeBar => {
      const drift = BigInt(random.int(-40, 40));
      const b = base[i] ?? 1n;
      const q = quote[i] ?? 1n;
      base[i] = (b * (10_000n + drift)) / 10_000n + 1n;
      quote[i] = (q * (10_000n - drift)) / 10_000n + 1n;
      const burst = random.int(0, 99) === 0 ? 20n : 1n;
      const v = (volume[i] ?? 1_000n) * burst;
      return {
        pool,
        reserveBase: TokenAmount.parse(base[i] ?? 1n),
        reserveQuote: TokenAmount.parse(quote[i] ?? 1n),
        baseDecimals: 6,
        feeBps: Bps.parse(25),
        quoteUsd: SOL_USD,
        volume1hUsd: { num: v, den: 1n },
        volume24hUsd: { num: (volume[i] ?? 1_000n) * 24n, den: 1n },
        buys: random.int(0, 20),
        sells: random.int(0, 20),
        lastUpdateTick: t,
      };
    });
    frames.push({ tick: t, solUsd: SOL_USD, bars });
  }
  return frames;
}
