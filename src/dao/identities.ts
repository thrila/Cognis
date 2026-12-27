import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow } from "./rows.js";

// GitHub, Google and Privy accounts linked to users (migrations/0008_oauth.sql, 0015_privy.sql).

export type Provider = "github" | "google" | "privy";

export interface IdentityRow {
  provider: Provider;
  subject: string;
  userId: string;
  handle: string | null;
  createdAt: number;
}

const Row = z
  .object({ provider: z.enum(["github", "google", "privy"]), subject: z.string(), user_id: z.string(), handle: z.string().nullable(), created_at: z.number().int() })
  .transform((r): IdentityRow => ({ provider: r.provider, subject: r.subject, userId: r.user_id, handle: r.handle, createdAt: r.created_at }));

export interface IdentityDao {
  insert(row: IdentityRow): SqlStatement;
  get(provider: Provider, subject: string): Promise<IdentityRow | null>;
}

class Identities implements IdentityDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: IdentityRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(r.provider, r.subject, r.userId, r.handle, r.createdAt);
  }

  async get(provider: Provider, subject: string): Promise<IdentityRow | null> {
    return parseOptionalRow("identities", Row, await this.db.prepare("SELECT * FROM identities WHERE provider = ? AND subject = ?").bind(provider, subject).first());
  }
}

export const newIdentityDao = (db: SqlDb): IdentityDao => new Identities(db);
