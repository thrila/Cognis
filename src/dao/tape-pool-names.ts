import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

// Each tape pool's token symbols and DEX (MN-TR-8). Append-only: a name is written once and a
// second write for the same (tape, pool) keeps the first (MN-TR-1).

export interface PoolNameRow {
  tapeId: string;
  poolAddress: string;
  baseSymbol: string;
  quoteSymbol: string;
  dex: string;
}

const Row = z
  .object({ tape_id: z.string(), pool_address: z.string(), base_symbol: z.string(), quote_symbol: z.string(), dex: z.string() })
  .transform((r): PoolNameRow => ({ tapeId: r.tape_id, poolAddress: r.pool_address, baseSymbol: r.base_symbol, quoteSymbol: r.quote_symbol, dex: r.dex }));

export interface TapePoolNameDao {
  insert(row: PoolNameRow): SqlStatement;
  listByTape(tapeId: string): Promise<PoolNameRow[]>;
}

class TapePoolNames implements TapePoolNameDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: PoolNameRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO tape_pool_names (tape_id, pool_address, base_symbol, quote_symbol, dex) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tape_id, pool_address) DO NOTHING")
      .bind(r.tapeId, r.poolAddress, r.baseSymbol, r.quoteSymbol, r.dex);
  }

  async listByTape(tapeId: string): Promise<PoolNameRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM tape_pool_names WHERE tape_id = ? ORDER BY pool_address").bind(tapeId).all();
    return parseRows("tape_pool_names", Row, results);
  }
}

export const newTapePoolNameDao = (db: SqlDb): TapePoolNameDao => new TapePoolNames(db);
