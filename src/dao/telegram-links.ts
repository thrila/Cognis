import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRow } from "./rows.js";

const Consumed = z.object({ user_id: z.string() });

export interface TelegramLinkDao {
  insert(code: string, userId: string, expiresAt: number): SqlStatement;
  /** Uses the code once, before it expires; returns whose it was. */
  consume(code: string, now: number): Promise<string | null>;
}

class TelegramLinks implements TelegramLinkDao {
  constructor(private readonly db: SqlDb) {}

  insert(code: string, userId: string, expiresAt: number): SqlStatement {
    return this.db.prepare("INSERT INTO telegram_links (code, user_id, expires_at, used_at) VALUES (?, ?, ?, NULL)").bind(code, userId, expiresAt);
  }

  async consume(code: string, now: number): Promise<string | null> {
    const row = await this.db
      .prepare("UPDATE telegram_links SET used_at = ? WHERE code = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id")
      .bind(now, code, now)
      .first();
    return row === null ? null : parseRow("telegram_links", Consumed, row).user_id;
  }
}

export const newTelegramLinkDao = (db: SqlDb): TelegramLinkDao => new TelegramLinks(db);
