import { decodeFrame } from "../core/tape-codec.js";
import { liquidityUsd, priceUsd, type TapeBar, type TapeFrame } from "../core/tape.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { fractionText } from "../model/decimal.js";
import type { TapeRepository } from "../repository/catalog.js";

// Read side of tapes for agents and the web app: list_tapes, list_pools, get_market.
// Numbers are decimal text, never floats.

export interface TapeSummary {
  id: string;
  name: string;
  status: "recording" | "done";
  pools: string[];
  tick_seconds: number;
  started_at: number;
  ended_at: number | null;
  last_tick: number | null;
}

export interface PoolSnapshot {
  pool: string;
  tape: string;
  tick: number;
  price_usd: string;
  liquidity_usd: string;
  volume_1h_usd: string;
  volume_24h_usd: string;
  buys: number;
  sells: number;
  fee_bps: number;
  stale_ticks: number;
  /** The pool's name as stored when its tape started; null when none was (MN-TR-8). */
  base_symbol: string | null;
  quote_symbol: string | null;
  dex: string | null;
}

interface StoredName {
  baseSymbol: string;
  quoteSymbol: string;
  dex: string;
}

export interface MarketService {
  listTapes(): Promise<TapeSummary[]>;
  /** Pools on the newest tape, with their latest bar. */
  listPools(): Promise<PoolSnapshot[]>;
  market(pool: string): Promise<Result<PoolSnapshot>>;
}

const snapshot = (tape: string, frame: TapeFrame, b: TapeBar, name: StoredName | undefined): PoolSnapshot => ({
  pool: b.pool,
  tape,
  tick: frame.tick,
  price_usd: fractionText(priceUsd(b), 8),
  liquidity_usd: fractionText(liquidityUsd(b), 2),
  volume_1h_usd: fractionText(b.volume1hUsd, 2),
  volume_24h_usd: fractionText(b.volume24hUsd, 2),
  buys: b.buys,
  sells: b.sells,
  fee_bps: b.feeBps,
  stale_ticks: frame.tick - b.lastUpdateTick,
  base_symbol: name?.baseSymbol ?? null,
  quote_symbol: name?.quoteSymbol ?? null,
  dex: name?.dex ?? null,
});

class Market implements MarketService {
  constructor(private readonly tapes: TapeRepository) {}

  async listTapes(): Promise<TapeSummary[]> {
    const out: TapeSummary[] = [];
    for (const t of await this.tapes.list()) {
      const last = await this.tapes.lastFrame(t.id);
      out.push({ id: t.id, name: t.name, status: t.status, pools: t.poolAddresses, tick_seconds: t.tickSeconds, started_at: t.startedAt, ended_at: t.endedAt, last_tick: last?.tick ?? null });
    }
    return out;
  }

  private async latest(): Promise<{ tape: string; frame: TapeFrame } | null> {
    for (const t of await this.tapes.list()) {
      const row = await this.tapes.lastFrame(t.id);
      const frame = row === null ? null : decodeFrame(row.frameJson);
      if (frame !== null) return { tape: t.id, frame };
    }
    return null;
  }

  /** Names for one tape's pools, by address: a name is only ever read for its own (tape, pool). */
  private async names(tape: string): Promise<Map<string, StoredName>> {
    return new Map((await this.tapes.poolNames(tape)).map((n) => [n.poolAddress, n]));
  }

  async listPools(): Promise<PoolSnapshot[]> {
    const l = await this.latest();
    if (l === null) return [];
    const names = await this.names(l.tape);
    return l.frame.bars.map((b) => snapshot(l.tape, l.frame, b, names.get(b.pool)));
  }

  async market(pool: string): Promise<Result<PoolSnapshot>> {
    const l = await this.latest();
    const bar = l?.frame.bars.find((b) => b.pool === pool);
    if (l === null || bar === undefined) return fail(appError("not_found", `no recorded pool ${pool}`, { fix: "call list_pools" }));
    return ok(snapshot(l.tape, l.frame, bar, (await this.names(l.tape)).get(bar.pool)));
  }
}

export const newMarketService = (tapes: TapeRepository): MarketService => new Market(tapes);
