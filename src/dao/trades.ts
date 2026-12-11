import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

// The raw swap stream of a tape. MN-TR-5: written only with INSERT ... ON CONFLICT DO NOTHING
// on (tape, pool, tx hash, swap index), never select-then-insert (spec/tla/TapeDedupe.tla).

export interface TradeRow {
  tapeId: string;
  poolAddress: string;
  txHash: string;
  swapIndex: number;
  ts: number;
  side: "buy" | "sell";
  /** Base units, as a decimal string. */
  amountBase: string;
  amountQuote: string;
  /** As CoinGecko sent it; for display and audit only. */
  priceUsd: string;
}

const Row = z
  .object({
    tape_id: z.string(),
    pool_address: z.string(),
    tx_hash: z.string(),
    swap_index: z.number().int(),
    ts: z.number().int(),
    side: z.enum(["buy", "sell"]),
    amount_base: z.string(),
    amount_quote: z.string(),
    price_usd: z.string(),
  })
  .transform(
    (r): TradeRow => ({
      tapeId: r.tape_id,
      poolAddress: r.pool_address,
      txHash: r.tx_hash,
      swapIndex: r.swap_index,
      ts: r.ts,
      side: r.side,
      amountBase: r.amount_base,
      amountQuote: r.amount_quote,
      priceUsd: r.price_usd,
    }),
  );

export interface TradeDao {
  insert(row: TradeRow): SqlStatement;
  /** In time order, then by key, for the finaliser and for tests. */
  listByTape(tapeId: string): Promise<TradeRow[]>;
}

class Trades implements TradeDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: TradeRow): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO trades (tape_id, pool_address, tx_hash, swap_index, ts, side, amount_base, amount_quote, price_usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (tape_id, pool_address, tx_hash, swap_index) DO NOTHING`,
      )
      .bind(r.tapeId, r.poolAddress, r.txHash, r.swapIndex, r.ts, r.side, r.amountBase, r.amountQuote, r.priceUsd);
  }

  async listByTape(tapeId: string): Promise<TradeRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM trades WHERE tape_id = ? ORDER BY ts, pool_address, tx_hash, swap_index").bind(tapeId).all();
    return parseRows("trades", Row, results);
  }
}

export const newTradeDao = (db: SqlDb): TradeDao => new Trades(db);
