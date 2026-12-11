import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow } from "./rows.js";

export interface ChallengeRow {
  nonce: string;
  address: string;
  message: string;
  expiresAt: number;
  usedAt: number | null;
}

const Row = z
  .object({ nonce: z.string(), address: z.string(), message: z.string(), expires_at: z.number().int(), used_at: z.number().int().nullable() })
  .transform((r): ChallengeRow => ({ nonce: r.nonce, address: r.address, message: r.message, expiresAt: r.expires_at, usedAt: r.used_at }));

export interface SiwsDao {
  insert(row: ChallengeRow): SqlStatement;
  get(nonce: string): Promise<ChallengeRow | null>;
  /** Marks the challenge used if it is unused and unexpired; changes = 1 only for the first caller. */
  consume(nonce: string, now: number): SqlStatement;
}

class Siws implements SiwsDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: ChallengeRow): SqlStatement {
    return this.db.prepare("INSERT INTO siws_challenges (nonce, address, message, expires_at, used_at) VALUES (?, ?, ?, ?, ?)").bind(r.nonce, r.address, r.message, r.expiresAt, r.usedAt);
  }

  async get(nonce: string): Promise<ChallengeRow | null> {
    return parseOptionalRow("siws_challenges", Row, await this.db.prepare("SELECT * FROM siws_challenges WHERE nonce = ?").bind(nonce).first());
  }

  consume(nonce: string, now: number): SqlStatement {
    return this.db.prepare("UPDATE siws_challenges SET used_at = ? WHERE nonce = ? AND used_at IS NULL AND expires_at > ?").bind(now, nonce, now);
  }
}

export const newSiwsDao = (db: SqlDb): SiwsDao => new Siws(db);
