import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// One row per tick: the canonical JSON of a TapeFrame (src/core/tape.ts), decoded above this
// layer. The recorder writes; replay reads.

export interface FrameRow {
  tick: number;
  ts: number;
  frameJson: string;
}

const Row = z
  .object({ tick: z.number().int(), ts: z.number().int(), frame_json: z.string() })
  .transform((r): FrameRow => ({ tick: r.tick, ts: r.ts, frameJson: r.frame_json }));

export interface TapeFrameDao {
  /** Idempotent: a frame already stored for (tape, tick) is kept as it was. */
  insert(tapeId: string, frame: FrameRow): SqlStatement;
  /**
   * The recorder's insert: writes nothing unless the tape is still recording, so a finished
   * tape, whose frames replay and its hash depend on, never changes afterwards.
   */
  insertWhileRecording(tapeId: string, frame: FrameRow): SqlStatement;
  /** Frames with fromTick <= tick <= toTick, in tick order. */
  range(tapeId: string, fromTick: number, toTick: number): Promise<FrameRow[]>;
  /** The frame with the highest tick, or null for an empty tape. */
  last(tapeId: string): Promise<FrameRow | null>;
}

class TapeFrames implements TapeFrameDao {
  constructor(private readonly db: SqlDb) {}

  insert(tapeId: string, f: FrameRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO tape_frames (tape_id, tick, ts, frame_json) VALUES (?, ?, ?, ?) ON CONFLICT (tape_id, tick) DO NOTHING")
      .bind(tapeId, f.tick, f.ts, f.frameJson);
  }

  insertWhileRecording(tapeId: string, f: FrameRow): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO tape_frames (tape_id, tick, ts, frame_json)
         SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tapes WHERE id = ? AND status = 'recording')
         ON CONFLICT (tape_id, tick) DO NOTHING`,
      )
      .bind(tapeId, f.tick, f.ts, f.frameJson, tapeId);
  }

  async range(tapeId: string, fromTick: number, toTick: number): Promise<FrameRow[]> {
    const { results } = await this.db
      .prepare("SELECT tick, ts, frame_json FROM tape_frames WHERE tape_id = ? AND tick BETWEEN ? AND ? ORDER BY tick")
      .bind(tapeId, fromTick, toTick)
      .all();
    return parseRows("tape_frames", Row, results);
  }

  async last(tapeId: string): Promise<FrameRow | null> {
    const row = await this.db.prepare("SELECT tick, ts, frame_json FROM tape_frames WHERE tape_id = ? ORDER BY tick DESC LIMIT 1").bind(tapeId).first();
    return parseOptionalRow("tape_frames", Row, row);
  }
}

export const newTapeFrameDao = (db: SqlDb): TapeFrameDao => new TapeFrames(db);
