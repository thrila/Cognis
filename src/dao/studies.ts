import { z } from "zod";
import type { SqlDb } from "./db.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

// MN-SD-1: a saved study version never changes. There is no UPDATE in this file; a change
// inserts the next version, allocated inside the INSERT as strategies do.

export interface StudyRow {
  id: string;
  version: number;
  userId: string;
  question: string;
  hypothesis: string;
  strategiesJson: string;
  criteriaJson: string;
  tuningTapesJson: string;
  testTapesJson: string;
  testScenariosJson: string;
  createdAt: number;
}

export type NewStudy = Omit<StudyRow, "version">;

const Row = z
  .object({
    id: z.string(),
    version: z.number().int().min(1),
    user_id: z.string(),
    question: z.string(),
    hypothesis: z.string(),
    strategies_json: z.string(),
    criteria_json: z.string(),
    tuning_tapes_json: z.string(),
    test_tapes_json: z.string(),
    test_scenarios_json: z.string(),
    created_at: z.number().int(),
  })
  .transform(
    (r): StudyRow => ({
      id: r.id,
      version: r.version,
      userId: r.user_id,
      question: r.question,
      hypothesis: r.hypothesis,
      strategiesJson: r.strategies_json,
      criteriaJson: r.criteria_json,
      tuningTapesJson: r.tuning_tapes_json,
      testTapesJson: r.test_tapes_json,
      testScenariosJson: r.test_scenarios_json,
      createdAt: r.created_at,
    }),
  );

const Inserted = z.object({ version: z.number().int().min(1) });

export interface StudyDao {
  /** Inserts the next version of `id` for this user (1 if new). Returns the version. */
  insertNextVersion(row: NewStudy): Promise<number>;
  /** A version, or the latest when version is null. Only the owner's rows. */
  get(userId: string, id: string, version: number | null): Promise<StudyRow | null>;
  /** The latest version of each of the user's studies. */
  listLatest(userId: string): Promise<StudyRow[]>;
}

class Studies implements StudyDao {
  constructor(private readonly db: SqlDb) {}

  async insertNextVersion(r: NewStudy): Promise<number> {
    // As with strategies: another user's id gives version 1 here and the primary key refuses it.
    const out = await this.db
      .prepare(
        `INSERT INTO studies (id, version, user_id, question, hypothesis, strategies_json, criteria_json, tuning_tapes_json, test_tapes_json, test_scenarios_json, created_at)
         SELECT ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM studies WHERE id = ? AND user_id = ?
         RETURNING version`,
      )
      .bind(r.id, r.userId, r.question, r.hypothesis, r.strategiesJson, r.criteriaJson, r.tuningTapesJson, r.testTapesJson, r.testScenariosJson, r.createdAt, r.id, r.userId)
      .first();
    return parseRow("studies", Inserted, out).version;
  }

  async get(userId: string, id: string, version: number | null): Promise<StudyRow | null> {
    const stmt =
      version === null
        ? this.db.prepare("SELECT * FROM studies WHERE user_id = ? AND id = ? ORDER BY version DESC LIMIT 1").bind(userId, id)
        : this.db.prepare("SELECT * FROM studies WHERE user_id = ? AND id = ? AND version = ?").bind(userId, id, version);
    return parseOptionalRow("studies", Row, await stmt.first());
  }

  async listLatest(userId: string): Promise<StudyRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT s.* FROM studies s
         WHERE s.user_id = ? AND s.version = (SELECT MAX(version) FROM studies WHERE id = s.id)
         ORDER BY s.created_at DESC`,
      )
      .bind(userId)
      .all();
    return parseRows("studies", Row, results);
  }
}

export const newStudyDao = (db: SqlDb): StudyDao => new Studies(db);
