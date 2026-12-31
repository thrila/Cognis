import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// Agents that have connected (migrations/0026_sessions_agents.sql).

export interface AgentRow {
  userId: string;
  keyId: string;
  name: string;
  version: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
}
const Row = z
  .object({ user_id: z.string(), key_id: z.string(), name: z.string(), version: z.string().nullable(), first_seen_at: z.number().int(), last_seen_at: z.number().int() })
  .transform((r): AgentRow => ({ userId: r.user_id, keyId: r.key_id, name: r.name, version: r.version, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at }));

export interface AgentDao {
  /** Adds it, or moves on when it was last seen. One statement, so two at once cannot make two. */
  see(row: AgentRow): SqlStatement;
  touch(keyId: string, name: string, at: number): SqlStatement;
  /** The one that connected with this key last. */
  latest(keyId: string): Promise<AgentRow | null>;
  listByUser(userId: string, limit: number): Promise<AgentRow[]>;
}

class Agents implements AgentDao {
  constructor(private readonly db: SqlDb) {}

  see(r: AgentRow): SqlStatement {
    return this.db
      .prepare(
        "INSERT INTO agents (user_id, key_id, name, version, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (key_id, name) DO UPDATE SET version = excluded.version, last_seen_at = MAX(last_seen_at, excluded.last_seen_at)",
      )
      .bind(r.userId, r.keyId, r.name, r.version, r.firstSeenAt, r.lastSeenAt);
  }

  touch(keyId: string, name: string, at: number): SqlStatement {
    return this.db.prepare("UPDATE agents SET last_seen_at = MAX(last_seen_at, ?) WHERE key_id = ? AND name = ?").bind(at, keyId, name);
  }

  async latest(keyId: string): Promise<AgentRow | null> {
    return parseOptionalRow("agents", Row, await this.db.prepare("SELECT * FROM agents WHERE key_id = ? ORDER BY last_seen_at DESC, name LIMIT 1").bind(keyId).first());
  }

  async listByUser(userId: string, limit: number): Promise<AgentRow[]> {
    // One line for each agent, however many keys it has had. A key that is off is not a connection.
    const { results } = await this.db
      .prepare(
        "SELECT a.user_id, a.key_id, a.name, a.version, MIN(a.first_seen_at) AS first_seen_at, MAX(a.last_seen_at) AS last_seen_at FROM agents a JOIN api_keys k ON k.id = a.key_id WHERE a.user_id = ? AND k.revoked_at IS NULL GROUP BY a.name ORDER BY MAX(a.last_seen_at) DESC, a.name LIMIT ?",
      )
      .bind(userId, limit)
      .all();
    return parseRows("agents", Row, results);
  }
}

export const newAgentDao = (db: SqlDb): AgentDao => new Agents(db);
