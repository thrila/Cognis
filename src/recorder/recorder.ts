import type { PoolName } from "../core/pool-picker.js";
import { encodeFrame } from "../core/tape-codec.js";
import type { TapeFrame } from "../core/tape.js";
import { parseStreamMessage, type OnchainTrade, type PoolDetails } from "../model/coingecko.js";
import type { Fraction } from "../model/decimal.js";
import { TokenAmount, type Bps, type PoolId, type Ratio } from "../model/units.js";
import type { Clock } from "../platform/clock.js";
import type { RecordingRepository, TradeRow } from "../repository/recording.js";
import { BarBuilder, type Anchor } from "./bars.js";
import { CreditMeter, planDrops, type DropPlan } from "./credits.js";
import { restSwapIndex, streamSwapIndex } from "./trade-key.js";
import { decimalFraction, fractionToUnits, numberToUnits, usdToMicroPerUnit } from "./units.js";

// One recording: CoinGecko messages, REST anchors and backfill in; trades, 1-second frames and
// gaps out. No sockets, timers or fetch here: the Durable Object owns those and calls in.
//
// - Every frame and REST response is parsed with zod first; anything that fails is counted and
//   never written (MN-TR-3).
// - Trades are buffered for the open second and written with its frame in one batch.
// - Stream and backfill trades share one key, so a trade seen twice is stored once (MN-TR-5).

export interface RecorderPool {
  readonly pool: PoolId;
  readonly network: string;
  readonly baseDecimals: number;
  readonly quoteDecimals: number;
  readonly feeBps: Bps;
  /** Quoted in wrapped SOL: its anchors set the frames' SOL price. */
  readonly quoteIsSol: boolean;
  /** From the pool picker; a pool named by hand at start may have none (MN-TR-8). */
  readonly name?: PoolName | undefined;
}

/** One trade from REST "Trades by Pool Address", already parsed. */
export interface RestTrade {
  readonly txHash: string;
  readonly side: "buy" | "sell";
  /** Whole tokens, decimal strings. */
  readonly baseAmount: string;
  readonly quoteAmount: string;
  readonly priceUsd: string;
  readonly ts: number;
}

export interface RecorderStats {
  rejected: number;
  trades: number;
  ignored: number;
}

export interface RecorderDeps {
  tapeId: string;
  pools: readonly RecorderPool[];
  repo: Pick<RecordingRepository, "appendSecond" | "backfill" | "addGap">;
  clock: Clock;
  /** Monthly budget in tenths of a credit (MN-TR-4). */
  monthlyBudgetTenths: bigint;
  /** Called with each stored frame: live watches and live runs read it. */
  onFrame: (frame: TapeFrame) => Promise<void>;
}

export class Recorder {
  private readonly bars: BarBuilder;
  private readonly meter = new CreditMeter();
  private readonly pools: Map<PoolId, RecorderPool>;
  private pending: TradeRow[] = [];
  private gapsWritten = 0;
  readonly stats: RecorderStats = { rejected: 0, trades: 0, ignored: 0 };

  constructor(private readonly d: RecorderDeps) {
    this.pools = new Map(d.pools.map((p) => [p.pool, p]));
    this.bars = new BarBuilder(d.pools.map((p) => ({ pool: p.pool, baseDecimals: p.baseDecimals, feeBps: p.feeBps })));
  }

  activePools(): PoolId[] {
    return [...this.pools.keys()];
  }

  setSolUsd(r: Ratio): void {
    this.bars.setSolUsd(r);
  }

  /** One WebSocket frame. */
  onMessage(text: string): void {
    const m = parseStreamMessage(text);
    switch (m.kind) {
      case "rejected":
        this.stats.rejected += 1;
        return;
      case "trade":
        this.onTrade(m.trade);
        return;
      case "pool_stats": {
        const pool = this.known(m.stats.pa);
        if (pool === null) return void (this.stats.ignored += 1);
        this.meter.message(pool.pool, this.d.clock.now());
        const sum = (w: { bvo: number; svo: number }): Fraction | null => {
          const b = decimalOf(w.bvo);
          const s = decimalOf(w.svo);
          return b === null || s === null ? null : { num: b.num * s.den + s.num * b.den, den: b.den * s.den };
        };
        const h1 = sum(m.stats.h1);
        const h24 = sum(m.stats.h24);
        if (h1 !== null && h24 !== null) this.bars.volumes(pool.pool, h1, h24);
        return;
      }
      case "ohlcv": {
        // A cross-check only: bars are built from trades. It still costs credits.
        const pool = this.known(m.candle.pa);
        if (pool !== null) this.meter.message(pool.pool, this.d.clock.now());
        return;
      }
      case "control":
        return;
    }
  }

  private known(address: string): RecorderPool | null {
    for (const p of this.pools.values()) if (p.pool === address) return p;
    return null;
  }

  private onTrade(t: OnchainTrade): void {
    const pool = this.known(t.pa);
    if (pool === null) return void (this.stats.ignored += 1);
    this.meter.message(pool.pool, this.d.clock.now());
    const side = t.ty === "b" ? "buy" : "sell";
    const base = numberToUnits(t.to, pool.baseDecimals);
    const quote = numberToUnits(t.toq, pool.quoteDecimals);
    const index = streamSwapIndex(side, t.to, t.toq);
    if (base === null || quote === null || index === null) return void (this.stats.rejected += 1);
    this.bars.trade(pool.pool, { side, baseUnits: base, quoteUnits: quote });
    this.pending.push({ tapeId: this.d.tapeId, poolAddress: pool.pool, txHash: t.tx, swapIndex: index, ts: t.t, side, amountBase: base.toString(), amountQuote: quote.toString(), priceUsd: String(t.pu) });
    this.stats.trades += 1;
  }

  /**
   * A REST pool-details response, as JSON. Returns the drift in bps, or null. With `volumes`
   * (polling, where there is no pool-stats stream) it also sets the rolling volumes.
   */
  onAnchor(pool: PoolId, details: PoolDetails, volumes = false): number | null {
    const p = this.pools.get(pool);
    if (p === undefined) return null;
    this.meter.restCall(this.d.clock.now());
    const anchor = anchorFrom(p, details);
    if (anchor === null) {
      this.stats.rejected += 1;
      return null;
    }
    if (p.quoteIsSol) this.bars.setSolUsd(anchor.quoteUsd);
    const drift = this.bars.anchor(pool, anchor);
    // After the anchor: a pool has no bar state until its first anchor.
    if (volumes) {
      const v = details.data.attributes.volume_usd;
      const h1 = decimalFraction(v.h1);
      const h24 = decimalFraction(v.h24);
      if (h1 !== null && h24 !== null) this.bars.volumes(pool, h1, h24);
    }
    return drift;
  }

  /** REST trades as rows, keyed as backfill keys them; the unreadable ones are counted as rejected. */
  private rowsOf(pool: PoolId, p: RecorderPool, trades: readonly RestTrade[]): TradeRow[] {
    const rows: TradeRow[] = [];
    for (const t of trades) {
      const base = fractionOf(t.baseAmount, p.baseDecimals);
      const quote = fractionOf(t.quoteAmount, p.quoteDecimals);
      const index = restSwapIndex(t.side, t.baseAmount, t.quoteAmount);
      if (base === null || quote === null || index === null) {
        this.stats.rejected += 1;
        continue;
      }
      rows.push({ tapeId: this.d.tapeId, poolAddress: pool, txHash: t.txHash, swapIndex: index, ts: t.ts, side: t.side, amountBase: base, amountQuote: quote, priceUsd: t.priceUsd });
    }
    return rows;
  }

  /** REST backfill for a gap: stored with the same key as streamed trades, so overlap is kept once. */
  async onBackfill(pool: PoolId, trades: readonly RestTrade[]): Promise<number> {
    const p = this.pools.get(pool);
    if (p === undefined) return 0;
    this.meter.restCall(this.d.clock.now());
    const rows = this.rowsOf(pool, p, trades);
    await this.d.repo.backfill(rows);
    return rows.length;
  }

  /**
   * New trades from a REST poll, already filtered to ones not seen before. They count toward
   * the open second, like streamed trades: the frame shows them when they were learned, never
   * earlier, so nothing is known before it could have been.
   */
  onPolledTrades(pool: PoolId, trades: readonly RestTrade[]): number {
    const p = this.pools.get(pool);
    if (p === undefined) return 0;
    this.meter.poolCall(pool, this.d.clock.now());
    const rows = this.rowsOf(pool, p, trades);
    for (const r of rows) {
      const base = TokenAmount.safeParse(BigInt(r.amountBase));
      const quote = TokenAmount.safeParse(BigInt(r.amountQuote));
      if (base.success && quote.success) this.bars.trade(pool, { side: r.side, baseUnits: base.data, quoteUnits: quote.data });
    }
    this.pending.push(...rows);
    this.stats.trades += rows.length;
    return rows.length;
  }

  /**
   * Closes one second: writes its trades and frame in one batch, any gap that just closed, and
   * hands the frame on. `connected` is false when the stream was down for any of the second.
   */
  async onSecond(tick: number, connected: boolean, reason = "stream disconnected"): Promise<TapeFrame | null> {
    const frame = this.bars.close(tick, connected, reason);
    const trades = this.pending;
    this.pending = [];
    await this.d.repo.appendSecond(this.d.tapeId, trades, frame === null ? null : { tick: frame.tick, ts: this.d.clock.now(), frameJson: encodeFrame(frame) });
    await this.writeClosedGaps(false);
    if (frame !== null) await this.d.onFrame(frame);
    return frame;
  }

  /**
   * A second the recorder did not watch (a late alarm, or one before a restart): a gap and no
   * frame, since any frame would be built from state learned afterwards. Trades already
   * received are still stored with their own timestamps.
   */
  async skipSecond(tick: number, reason: string): Promise<void> {
    this.bars.close(tick, false, reason);
    const trades = this.pending;
    this.pending = [];
    await this.d.repo.appendSecond(this.d.tapeId, trades, null);
    await this.writeClosedGaps(false);
  }

  /** Writes the gaps not yet stored: the closed ones, or all of them when the recording ends. */
  private async writeClosedGaps(includeOpen: boolean): Promise<void> {
    const gaps = includeOpen ? this.bars.gapsSoFar() : this.bars.closedGaps();
    for (const g of gaps.slice(this.gapsWritten)) await this.d.repo.addGap({ tapeId: this.d.tapeId, fromTick: g.fromTick, toTick: g.toTick, reason: g.reason });
    this.gapsWritten = gaps.length;
  }

  /** MN-TR-4: drops the quietest pools while the month's projection is over budget. */
  checkBudget(): DropPlan {
    const w = this.meter.window(this.d.clock.now());
    const plan = planDrops(w.perPool, w.rest, this.d.monthlyBudgetTenths);
    for (const p of plan.drop) {
      this.pools.delete(p);
      this.bars.drop(p);
    }
    return plan;
  }

  /** Writes a gap still open at the end of the recording. */
  async finish(): Promise<void> {
    await this.writeClosedGaps(true);
  }
}

const decimalOf = (n: number): Fraction | null => (Number.isFinite(n) && n >= 0 ? decimalFraction(n.toFixed(6)) : null);

const fractionOf = (text: string, decimals: number): string | null => {
  const f = decimalFraction(text);
  if (f === null) return null;
  const units = fractionToUnits(f, decimals);
  return units === null ? null : units.toString();
};

/** Token balances when the API gives them; otherwise a 50/50 split of the USD reserve, flagged. */
export function anchorFrom(p: RecorderPool, d: PoolDetails): Anchor | null {
  const a = d.data.attributes;
  const quotePrice = decimalFraction(a.quote_token_price_usd);
  const basePrice = decimalFraction(a.base_token_price_usd);
  if (quotePrice === null || basePrice === null || quotePrice.num === 0n || basePrice.num === 0n) return null;
  const quoteUsd = usdToMicroPerUnit(quotePrice, p.quoteDecimals);
  if (quoteUsd === null) return null;
  const baseBal = a.base_token_balance === null || a.base_token_balance === undefined ? null : decimalFraction(a.base_token_balance);
  const quoteBal = a.quote_token_balance === null || a.quote_token_balance === undefined ? null : decimalFraction(a.quote_token_balance);
  if (baseBal !== null && quoteBal !== null) {
    const reserveBase = fractionToUnits(baseBal, p.baseDecimals);
    const reserveQuote = fractionToUnits(quoteBal, p.quoteDecimals);
    return reserveBase === null || reserveQuote === null || reserveBase === 0n || reserveQuote === 0n ? null : { reserveBase, reserveQuote, quoteUsd, fromUsdSplit: false };
  }
  const reserveUsd = a.reserve_in_usd === null ? null : decimalFraction(a.reserve_in_usd);
  if (reserveUsd === null) return null;
  // Half the USD reserve on each side, divided by that side's USD price.
  const half: Fraction = { num: reserveUsd.num, den: reserveUsd.den * 2n };
  const reserveBase = fractionToUnits({ num: half.num * basePrice.den, den: half.den * basePrice.num }, p.baseDecimals);
  const reserveQuote = fractionToUnits({ num: half.num * quotePrice.den, den: half.den * quotePrice.num }, p.quoteDecimals);
  return reserveBase === null || reserveQuote === null || reserveBase === 0n || reserveQuote === 0n ? null : { reserveBase, reserveQuote, quoteUsd, fromUsdSplit: true };
}
