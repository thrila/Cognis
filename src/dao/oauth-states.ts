import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow } from "./rows.js";

// OAuth sign-in attempts: the state and its PKCE verifier (migrations/0008_oauth.sql).

export interface OAuthStateRow {
  state: string;
  provider: string;
  verifier: string;
  expiresAt: number;
  usedAt: number | null;
}

const Row = z
  .object({ state: z.string(), provider: z.string(), verifier: z.string(), expires_at: z.number().int(), used_at: z.number().int().nullable() })
  .transform((r): OAuthStateRow => ({ state: r.state, provider: r.provider, verifier: r.verifier, expiresAt: r.expires_at, usedAt: r.used_at }));

export interface OAuthStateDao {
  insert(row: OAuthStateRow): SqlStatement;
  get(state: string): Promise<OAuthStateRow | null>;
  /** Marks the state used if it is unused and unexpired; changes = 1 only for the first caller. */
  consume(state: string, now: number): SqlStatement;
}

class OAuthStates implements OAuthStateDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: OAuthStateRow): SqlStatement {
    return this.db.prepare("INSERT INTO oauth_states (state, provider, verifier, expires_at, used_at) VALUES (?, ?, ?, ?, ?)").bind(r.state, r.provider, r.verifier, r.expiresAt, r.usedAt);
  }

  async get(state: string): Promise<OAuthStateRow | null> {
    return parseOptionalRow("oauth_states", Row, await this.db.prepare("SELECT * FROM oauth_states WHERE state = ?").bind(state).first());
  }

  consume(state: string, now: number): SqlStatement {
    return this.db.prepare("UPDATE oauth_states SET used_at = ? WHERE state = ? AND used_at IS NULL AND expires_at > ?").bind(now, state, now);
  }
}

export const newOAuthStateDao = (db: SqlDb): OAuthStateDao => new OAuthStates(db);
