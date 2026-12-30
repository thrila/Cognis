import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

export interface ChannelRow {
  userId: string;
  kind: "telegram" | "webhook" | "push";
  target: string;
  secret: string | null;
  minSeverity: "info" | "notable" | "urgent";
  createdAt: number;
}

const Row = z
  .object({
    user_id: z.string(),
    kind: z.enum(["telegram", "webhook", "push"]),
    target: z.string(),
    secret: z.string().nullable(),
    min_severity: z.enum(["info", "notable", "urgent"]),
    created_at: z.number().int(),
  })
  .transform((r): ChannelRow => ({ userId: r.user_id, kind: r.kind, target: r.target, secret: r.secret, minSeverity: r.min_severity, createdAt: r.created_at }));

export interface ChannelDao {
  /** One channel of each kind per user; setting it again replaces it. */
  upsert(row: ChannelRow): SqlStatement;
  list(userId: string): Promise<ChannelRow[]>;
  get(userId: string, kind: ChannelRow["kind"]): Promise<ChannelRow | null>;
  remove(userId: string, kind: ChannelRow["kind"]): SqlStatement;
}

class Channels implements ChannelDao {
  constructor(private readonly db: SqlDb) {}

  upsert(r: ChannelRow): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO channels (user_id, kind, target, secret, min_severity, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, kind) DO UPDATE SET target = excluded.target, secret = excluded.secret, min_severity = excluded.min_severity, created_at = excluded.created_at`,
      )
      .bind(r.userId, r.kind, r.target, r.secret, r.minSeverity, r.createdAt);
  }

  async list(userId: string): Promise<ChannelRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM channels WHERE user_id = ? ORDER BY kind").bind(userId).all();
    return parseRows("channels", Row, results);
  }

  async get(userId: string, kind: ChannelRow["kind"]): Promise<ChannelRow | null> {
    return parseOptionalRow("channels", Row, await this.db.prepare("SELECT * FROM channels WHERE user_id = ? AND kind = ?").bind(userId, kind).first());
  }

  remove(userId: string, kind: ChannelRow["kind"]): SqlStatement {
    return this.db.prepare("DELETE FROM channels WHERE user_id = ? AND kind = ?").bind(userId, kind);
  }
}

export const newChannelDao = (db: SqlDb): ChannelDao => new Channels(db);
