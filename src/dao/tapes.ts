import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// Tape headers. Frames live in tape_frames (tape-frames.ts), which has its own writer.

export interface TapeRow {
  id: string;
  name: string;
  poolAddresses: string[];
  tickSeconds: number;
  startedAt: number;
  endedAt: number | null;
  status: "recording" | "done";
  r2Key: string | null;
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const PoolList = z.string().transform((text, ctx) => {
  const parsed = z.array(z.string()).safeParse(parseJson(text));
  if (!parsed.success) {
    ctx.addIssue({ code: "custom", message: "pool_addresses is not a JSON array of strings" });
    return z.NEVER;
  }
  return parsed.data;
});

const Row = z
  .object({
    id: z.string(),
    name: z.string(),
    pool_addresses: PoolList,
    tick_seconds: z.number().int(),
    started_at: z.number().int(),
    ended_at: z.number().int().nullable(),
    status: z.enum(["recording", "done"]),
    r2_key: z.string().nullable(),
  })
  .transform(
    (r): TapeRow => ({
      id: r.id,
      name: r.name,
      poolAddresses: r.pool_addresses,
      tickSeconds: r.tick_seconds,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      status: r.status,
      r2Key: r.r2_key,
    }),
  );

export interface TapeDao {
  insert(row: TapeRow): SqlStatement;
  get(id: string): Promise<TapeRow | null>;
  list(): Promise<TapeRow[]>;
  finish(id: string, endedAt: number, r2Key: string | null): SqlStatement;
}

class Tapes implements TapeDao {
  constructor(private readonly db: SqlDb) {}

  insert(t: TapeRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO tapes (id, name, pool_addresses, tick_seconds, started_at, ended_at, status, r2_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(t.id, t.name, JSON.stringify(t.poolAddresses), t.tickSeconds, t.startedAt, t.endedAt, t.status, t.r2Key);
  }

  async get(id: string): Promise<TapeRow | null> {
    return parseOptionalRow("tapes", Row, await this.db.prepare("SELECT * FROM tapes WHERE id = ?").bind(id).first());
  }

  async list(): Promise<TapeRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM tapes ORDER BY started_at DESC").all();
    return parseRows("tapes", Row, results);
  }

  finish(id: string, endedAt: number, r2Key: string | null): SqlStatement {
    return this.db.prepare("UPDATE tapes SET status = 'done', ended_at = ?, r2_key = ? WHERE id = ? AND status = 'recording'").bind(endedAt, r2Key, id);
  }
}

export const newTapeDao = (db: SqlDb): TapeDao => new Tapes(db);
