import { z } from "zod";
import type { SqlDb } from "./db.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

// MN-ST-4: a saved version never changes. There is no UPDATE in this file; an edit inserts
// the next version, allocated inside the INSERT so two concurrent edits cannot share one.

export interface StrategyRow {
  id: string;
  version: number;
  userId: string;
  name: string;
  specJson: string;
  createdBy: string;
  createdAt: number;
}

export type NewStrategy = Omit<StrategyRow, "version">;

const Row = z
  .object({
    id: z.string(),
    version: z.number().int().min(1),
    user_id: z.string(),
    name: z.string(),
    spec_json: z.string(),
    created_by: z.string(),
    created_at: z.number().int(),
  })
  .transform((r): StrategyRow => ({ id: r.id, version: r.version, userId: r.user_id, name: r.name, specJson: r.spec_json, createdBy: r.created_by, createdAt: r.created_at }));

const Inserted = z.object({ version: z.number().int().min(1) });

export interface StrategyDao {
  /** Inserts the next version of `id` for this user (1 if new). Returns the version. */
  insertNextVersion(row: NewStrategy): Promise<number>;
  /** A version, or the latest when version is null. Only the owner's rows. */
  get(userId: string, id: string, version: number | null): Promise<StrategyRow | null>;
  /** The latest version of each of the user's strategies. */
  listLatest(userId: string): Promise<StrategyRow[]>;
}

class Strategies implements StrategyDao {
  constructor(private readonly db: SqlDb) {}

  async insertNextVersion(row: NewStrategy): Promise<number> {
    // If another user owns `id`, the MAX over this user's rows is empty, version 1 is chosen,
    // and the primary key refuses the insert: an id can never gain a second owner.
    const out = await this.db
      .prepare(
        `INSERT INTO strategies (id, version, user_id, name, spec_json, created_by, created_at)
         SELECT ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?, ? FROM strategies WHERE id = ? AND user_id = ?
         RETURNING version`,
      )
      .bind(row.id, row.userId, row.name, row.specJson, row.createdBy, row.createdAt, row.id, row.userId)
      .first();
    return parseRow("strategies", Inserted, out).version;
  }

  async get(userId: string, id: string, version: number | null): Promise<StrategyRow | null> {
    const stmt =
      version === null
        ? this.db.prepare("SELECT * FROM strategies WHERE user_id = ? AND id = ? ORDER BY version DESC LIMIT 1").bind(userId, id)
        : this.db.prepare("SELECT * FROM strategies WHERE user_id = ? AND id = ? AND version = ?").bind(userId, id, version);
    return parseOptionalRow("strategies", Row, await stmt.first());
  }

  async listLatest(userId: string): Promise<StrategyRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT s.* FROM strategies s
         WHERE s.user_id = ? AND s.version = (SELECT MAX(version) FROM strategies WHERE id = s.id)
         ORDER BY s.created_at DESC`,
      )
      .bind(userId)
      .all();
    return parseRows("strategies", Row, results);
  }
}

export const newStrategyDao = (db: SqlDb): StrategyDao => new Strategies(db);
