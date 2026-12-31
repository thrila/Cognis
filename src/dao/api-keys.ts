import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// MN-API-3: this table holds only the SHA-256 hex of each key, never the key.

export interface ApiKeyRow {
  id: string;
  userId: string;
  keyHash: string;
  label: string;
  createdAt: number;
  revokedAt: number | null;
  /** When a sign-in ends. Null: never, until it is turned off. */
  expiresAt: number | null;
}

const Row = z
  .object({
    id: z.string(),
    user_id: z.string(),
    key_hash: z.string().regex(/^[0-9a-f]{64}$/),
    label: z.string(),
    created_at: z.number().int(),
    revoked_at: z.number().int().nullable(),
    expires_at: z.number().int().nullable(),
  })
  .transform((r): ApiKeyRow => ({ id: r.id, userId: r.user_id, keyHash: r.key_hash, label: r.label, createdAt: r.created_at, revokedAt: r.revoked_at, expiresAt: r.expires_at }));

export interface ApiKeyDao {
  insert(row: ApiKeyRow): SqlStatement;
  /** The key with this hash, only if it is not revoked and has not ended. */
  findActiveByHash(keyHash: string, now: number): Promise<ApiKeyRow | null>;
  listByUser(userId: string): Promise<ApiKeyRow[]>;
  revoke(userId: string, id: string, at: number): SqlStatement;
}

class ApiKeys implements ApiKeyDao {
  constructor(private readonly db: SqlDb) {}

  insert(row: ApiKeyRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO api_keys (id, user_id, key_hash, label, created_at, revoked_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(row.id, row.userId, row.keyHash, row.label, row.createdAt, row.revokedAt, row.expiresAt);
  }

  async findActiveByHash(keyHash: string, now: number): Promise<ApiKeyRow | null> {
    const row = await this.db.prepare("SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)").bind(keyHash, now).first();
    return parseOptionalRow("api_keys", Row, row);
  }

  async listByUser(userId: string): Promise<ApiKeyRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at").bind(userId).all();
    return parseRows("api_keys", Row, results);
  }

  revoke(userId: string, id: string, at: number): SqlStatement {
    return this.db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").bind(at, id, userId);
  }
}

export const newApiKeyDao = (db: SqlDb): ApiKeyDao => new ApiKeys(db);
