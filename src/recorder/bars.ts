import type { Fraction } from "../model/decimal.js";
import { TokenAmount, type Bps, type PoolId, type Ratio } from "../model/units.js";
import type { TapeBar, TapeFrame } from "../core/tape.js";

// The 1-second bar builder (SPEC.md "Tape recorder"; docs/mvp-spec.md "Ticks are 1 second").
// Pure: the recorder feeds it anchors, trades and stats, and closes one tick at a time.
//
// - A REST anchor sets a pool's reserves and USD price. Between anchors each trade is applied
//   to the reserves. When the next anchor arrives, the gap between the rolled-forward and the
//   anchored reserves is the drift; above 50 bps the pool is approximate until an anchor
//   agrees again.
// - A connected second with no trades carries the state forward and counts as known: its
//   bar's lastUpdateTick is that tick. A second while disconnected is a gap (MN-TR-6): bars
//   keep their old lastUpdateTick, so the tick reads as stale, and the gap is recorded.
// - Ticks only go up (MN-TR-2): closing a tick at or below the last one closes nothing.

export const DRIFT_LIMIT_BPS = 50;

export interface PoolSpec {
  readonly pool: PoolId;
  readonly baseDecimals: number;
  readonly feeBps: Bps;
}

export interface Anchor {
  readonly reserveBase: TokenAmount;
  readonly reserveQuote: TokenAmount;
  /** Micro-USDC per quote base unit. */
  readonly quoteUsd: Ratio;
  /** True when reserves were split 50/50 from a USD total, not read as token balances. */
  readonly fromUsdSplit: boolean;
}

export interface SwapEvent {
  /** "buy": base leaves the pool, quote enters. */
  readonly side: "buy" | "sell";
  readonly baseUnits: TokenAmount;
  readonly quoteUnits: TokenAmount;
}

export interface Gap {
  readonly fromTick: number;
  readonly toTick: number;
  readonly reason: string;
}

interface PoolState {
  spec: PoolSpec;
  reserveBase: bigint;
  reserveQuote: bigint;
  quoteUsd: Ratio;
  volume1hUsd: Fraction;
  volume24hUsd: Fraction;
  buys: number;
  sells: number;
  lastUpdateTick: number;
  driftBps: number;
  approximate: boolean;
}

export interface PoolStatus {
  readonly pool: PoolId;
  readonly anchored: boolean;
  readonly driftBps: number;
  readonly approximate: boolean;
}

const ZERO: Fraction = { num: 0n, den: 1n };

/** |a - b| / b in whole bps, rounded up; 10_000 when b is zero and a is not. */
function driftBps(rolled: bigint, anchored: bigint): number {
  if (anchored === 0n) return rolled === 0n ? 0 : 10_000;
  const diff = rolled > anchored ? rolled - anchored : anchored - rolled;
  const bps = (diff * 10_000n + anchored - 1n) / anchored;
  return bps > 10_000n ? 10_000 : Number(bps);
}

export class BarBuilder {
  private readonly pools = new Map<PoolId, PoolState | null>();
  private solUsd: Ratio | null = null;
  private lastTick: number | null = null;
  private gap: { fromTick: number; reason: string } | null = null;
  private readonly gaps: Gap[] = [];

  constructor(specs: readonly PoolSpec[]) {
    for (const s of specs) this.pools.set(s.pool, null);
    this.specs = new Map(specs.map((s) => [s.pool, s]));
  }

  private readonly specs: Map<PoolId, PoolSpec>;

  setSolUsd(r: Ratio): void {
    this.solUsd = r;
  }

  /** A REST anchor. Returns the drift from the rolled-forward reserves, or null for a first anchor. */
  anchor(pool: PoolId, a: Anchor): number | null {
    const spec = this.specs.get(pool);
    if (spec === undefined) return null;
    const s = this.pools.get(pool) ?? null;
    if (s === null) {
      this.pools.set(pool, {
        spec,
        reserveBase: a.reserveBase,
        reserveQuote: a.reserveQuote,
        quoteUsd: a.quoteUsd,
        volume1hUsd: ZERO,
        volume24hUsd: ZERO,
        buys: 0,
        sells: 0,
        lastUpdateTick: this.lastTick === null ? 0 : this.lastTick + 1,
        driftBps: 0,
        approximate: a.fromUsdSplit,
      });
      return null;
    }
    const drift = Math.max(driftBps(s.reserveBase, a.reserveBase), driftBps(s.reserveQuote, a.reserveQuote));
    s.reserveBase = a.reserveBase;
    s.reserveQuote = a.reserveQuote;
    s.quoteUsd = a.quoteUsd;
    s.driftBps = drift;
    s.approximate = a.fromUsdSplit || drift > DRIFT_LIMIT_BPS;
    return drift;
  }

  /** Applies one swap to the reserves. False when the pool has no anchor yet. */
  trade(pool: PoolId, t: SwapEvent): boolean {
    const s = this.pools.get(pool) ?? null;
    if (s === null) return false;
    if (t.side === "buy") {
      s.reserveBase = t.baseUnits >= s.reserveBase ? 1n : s.reserveBase - t.baseUnits;
      s.reserveQuote += t.quoteUnits;
      s.buys += 1;
    } else {
      s.reserveQuote = t.quoteUnits >= s.reserveQuote ? 1n : s.reserveQuote - t.quoteUnits;
      s.reserveBase += t.baseUnits;
      s.sells += 1;
    }
    return true;
  }

  /** Rolling USD volumes from OnchainPoolStats (buy + sell volume of each window). */
  volumes(pool: PoolId, h1: Fraction, h24: Fraction): void {
    const s = this.pools.get(pool) ?? null;
    if (s === null) return;
    s.volume1hUsd = h1;
    s.volume24hUsd = h24;
  }

  /**
   * Closes one tick. `connected` says whether the stream was live for all of it. Returns the
   * frame, or null when the tick does not move forward, or nothing is anchored, or there is
   * no SOL price yet.
   */
  close(tick: number, connected: boolean, reason = "stream disconnected"): TapeFrame | null {
    if (this.lastTick !== null && tick <= this.lastTick) return null;
    if (connected && this.gap !== null) {
      this.gaps.push({ fromTick: this.gap.fromTick, toTick: tick - 1, reason: this.gap.reason });
      this.gap = null;
    }
    if (!connected && this.gap === null) this.gap = { fromTick: tick, reason };
    this.lastTick = tick;
    const bars: TapeBar[] = [];
    for (const s of this.pools.values()) {
      if (s === null) continue;
      if (connected) s.lastUpdateTick = tick;
      const reserveBase = TokenAmount.safeParse(s.reserveBase);
      const reserveQuote = TokenAmount.safeParse(s.reserveQuote);
      if (reserveBase.success && reserveQuote.success) {
        bars.push({
          pool: s.spec.pool,
          reserveBase: reserveBase.data,
          reserveQuote: reserveQuote.data,
          baseDecimals: s.spec.baseDecimals,
          feeBps: s.spec.feeBps,
          quoteUsd: s.quoteUsd,
          volume1hUsd: s.volume1hUsd,
          volume24hUsd: s.volume24hUsd,
          buys: s.buys,
          sells: s.sells,
          lastUpdateTick: s.lastUpdateTick,
        });
      }
      s.buys = 0;
      s.sells = 0;
    }
    if (bars.length === 0 || this.solUsd === null) return null;
    return { tick, solUsd: this.solUsd, bars };
  }

  /** Gaps that have ended, oldest first. */
  closedGaps(): readonly Gap[] {
    return this.gaps;
  }

  /** Closed gaps, plus the open one ending at the last closed tick. */
  gapsSoFar(): Gap[] {
    const open = this.gap === null || this.lastTick === null ? [] : [{ fromTick: this.gap.fromTick, toTick: this.lastTick, reason: this.gap.reason }];
    return [...this.gaps, ...open];
  }

  status(): PoolStatus[] {
    return [...this.pools.entries()].map(([pool, s]) => ({ pool, anchored: s !== null, driftBps: s?.driftBps ?? 0, approximate: s?.approximate ?? false }));
  }

  /** Stops building bars for a pool (dropped for credits). */
  drop(pool: PoolId): void {
    this.pools.delete(pool);
    this.specs.delete(pool);
  }
}
