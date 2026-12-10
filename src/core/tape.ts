import type { Fraction } from "../model/decimal.js";
import type { Bps, PoolId, Ratio, TokenAmount } from "../model/units.js";
import type { TapePool, TapeTick } from "./shadow.js";
import type { Metric, MetricView } from "./strategy.js";

// A recorded tape as the engine reads it: one frame per tick, one bar per pool.
// SPEC.md "Tape recorder" and docs/mvp-spec.md "Data model".

export interface TapeBar {
  readonly pool: PoolId;
  readonly reserveBase: TokenAmount;
  readonly reserveQuote: TokenAmount;
  readonly baseDecimals: number;
  readonly feeBps: Bps;
  /** Micro-USDC per quote base unit. */
  readonly quoteUsd: Ratio;
  readonly volume1hUsd: Fraction;
  readonly volume24hUsd: Fraction;
  readonly buys: number;
  readonly sells: number;
  /** Tick of the last real data for this pool (equal to the frame's tick unless stale). */
  readonly lastUpdateTick: number;
}

export interface TapeFrame {
  readonly tick: number;
  /** Micro-USDC per lamport. */
  readonly solUsd: Ratio;
  readonly bars: readonly TapeBar[];
}

export function toTapeTick(frame: TapeFrame): TapeTick {
  return {
    tick: frame.tick,
    solUsd: frame.solUsd,
    pools: frame.bars.map(
      (b): TapePool => ({ id: b.pool, reserveBase: b.reserveBase, reserveQuote: b.reserveQuote, feeBps: b.feeBps, quoteUsd: b.quoteUsd }),
    ),
  };
}

const MICRO = 1_000_000n;

/** USD per whole base token. */
export function priceUsd(b: TapeBar): Fraction {
  return {
    num: b.reserveQuote * b.quoteUsd.num * 10n ** BigInt(b.baseDecimals),
    den: b.reserveBase * b.quoteUsd.den * MICRO,
  };
}

/** Pool liquidity in USD: twice the quote side's value. */
export function liquidityUsd(b: TapeBar): Fraction {
  return { num: 2n * b.reserveQuote * b.quoteUsd.num, den: b.quoteUsd.den * MICRO };
}

/** (now - then) / then * 100, or null when then is zero. */
export function changePct(now: Fraction, then: Fraction): Fraction | null {
  if (then.num === 0n) return null;
  const num = (now.num * then.den - then.num * now.den) * 100n;
  const den = now.den * then.num;
  return den < 0n ? { num: -num, den: -den } : { num, den };
}

const int = (v: number): Fraction => ({ num: BigInt(v), den: 1n });

/**
 * What a strategy may see of one pool: the frames up to and including `index`, never later
 * ones (MN-RU-2). Returns null for a metric that needs more history than exists.
 */
export function metricView(frames: readonly TapeFrame[], index: number, pool: PoolId): MetricView {
  const barAt = (i: number): TapeBar | null => {
    if (i < 0 || i > index) return null;
    return frames[i]?.bars.find((b) => b.pool === pool) ?? null;
  };
  return (metric: Metric, ticks: number): Fraction | null => {
    const now = barAt(index);
    if (now === null) return null;
    switch (metric) {
      case "price_usd":
        return priceUsd(now);
      case "liquidity_usd":
        return liquidityUsd(now);
      case "volume_1h_usd":
        return now.volume1hUsd;
      case "volume_24h_usd":
        return now.volume24hUsd;
      case "buys":
        return int(now.buys);
      case "sells":
        return int(now.sells);
      case "ticks_since_update":
        return int((frames[index]?.tick ?? 0) - now.lastUpdateTick);
      case "price_change_pct": {
        const then = barAt(index - ticks);
        return then === null ? null : changePct(priceUsd(now), priceUsd(then));
      }
      case "liquidity_change_pct": {
        const then = barAt(index - ticks);
        return then === null ? null : changePct(liquidityUsd(now), liquidityUsd(then));
      }
      case "volume_1h_change_pct": {
        const then = barAt(index - ticks);
        return then === null ? null : changePct(now.volume1hUsd, then.volume1hUsd);
      }
    }
  };
}
