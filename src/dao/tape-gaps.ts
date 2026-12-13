import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

// Gaps in a recording (MN-TR-6). Append-only: a gap is written once (MN-TR-1).

export interface GapRow {
  tapeId: string;
  fromTick: number;
  toTick: number;
  reason: string;
}

const Row = z
  .object({ tape_id: z.string(), from_tick: z.number().int(), to_tick: z.number().int(), reason: z.string() })
  .transform((r): GapRow => ({ tapeId: r.tape_id, fromTick: r.from_tick, toTick: r.to_tick, reason: r.reason }));

export interface TapeGapDao {
  insert(row: GapRow): SqlStatement;
  /** Writes nothing unless the tape is still recording: a finished tape never changes. */
  insertWhileRecording(row: GapRow): SqlStatement;
  listByTape(tapeId: string): Promise<GapRow[]>;
}

class TapeGaps implements TapeGapDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: GapRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO tape_gaps (tape_id, from_tick, to_tick, reason) VALUES (?, ?, ?, ?) ON CONFLICT (tape_id, from_tick) DO NOTHING")
      .bind(r.tapeId, r.fromTick, r.toTick, r.reason.slice(0, 200));
  }

  insertWhileRecording(r: GapRow): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO tape_gaps (tape_id, from_tick, to_tick, reason)
         SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tapes WHERE id = ? AND status = 'recording')
         ON CONFLICT (tape_id, from_tick) DO NOTHING`,
      )
      .bind(r.tapeId, r.fromTick, r.toTick, r.reason.slice(0, 200), r.tapeId);
  }

  async listByTape(tapeId: string): Promise<GapRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM tape_gaps WHERE tape_id = ? ORDER BY from_tick").bind(tapeId).all();
    return parseRows("tape_gaps", Row, results);
  }
}

export const newTapeGapDao = (db: SqlDb): TapeGapDao => new TapeGaps(db);
