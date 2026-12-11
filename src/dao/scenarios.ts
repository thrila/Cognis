import { z } from "zod";
import type { SqlDb } from "./db.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

// Scenarios are versioned like strategies: no UPDATE, an edit inserts the next version.

export interface ScenarioRow {
  id: string;
  version: number;
  userId: string;
  name: string;
  shocksJson: string;
  createdAt: number;
}

export type NewScenario = Omit<ScenarioRow, "version">;

const Row = z
  .object({
    id: z.string(),
    version: z.number().int().min(1),
    user_id: z.string(),
    name: z.string(),
    shocks_json: z.string(),
    created_at: z.number().int(),
  })
  .transform((r): ScenarioRow => ({ id: r.id, version: r.version, userId: r.user_id, name: r.name, shocksJson: r.shocks_json, createdAt: r.created_at }));

const Inserted = z.object({ version: z.number().int().min(1) });

export interface ScenarioDao {
  insertNextVersion(row: NewScenario): Promise<number>;
  get(userId: string, id: string, version: number | null): Promise<ScenarioRow | null>;
  listLatest(userId: string): Promise<ScenarioRow[]>;
}

class Scenarios implements ScenarioDao {
  constructor(private readonly db: SqlDb) {}

  async insertNextVersion(row: NewScenario): Promise<number> {
    const out = await this.db
      .prepare(
        `INSERT INTO scenarios (id, version, user_id, name, shocks_json, created_at)
         SELECT ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ? FROM scenarios WHERE id = ? AND user_id = ?
         RETURNING version`,
      )
      .bind(row.id, row.userId, row.name, row.shocksJson, row.createdAt, row.id, row.userId)
      .first();
    return parseRow("scenarios", Inserted, out).version;
  }

  async get(userId: string, id: string, version: number | null): Promise<ScenarioRow | null> {
    const stmt =
      version === null
        ? this.db.prepare("SELECT * FROM scenarios WHERE user_id = ? AND id = ? ORDER BY version DESC LIMIT 1").bind(userId, id)
        : this.db.prepare("SELECT * FROM scenarios WHERE user_id = ? AND id = ? AND version = ?").bind(userId, id, version);
    return parseOptionalRow("scenarios", Row, await stmt.first());
  }

  async listLatest(userId: string): Promise<ScenarioRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT s.* FROM scenarios s
         WHERE s.user_id = ? AND s.version = (SELECT MAX(version) FROM scenarios WHERE id = s.id)
         ORDER BY s.created_at DESC`,
      )
      .bind(userId)
      .all();
    return parseRows("scenarios", Row, results);
  }
}

export const newScenarioDao = (db: SqlDb): ScenarioDao => new Scenarios(db);
