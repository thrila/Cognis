import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// Published findings never change: no UPDATE in this file.

export interface FindingsRow {
  id: string;
  userId: string;
  studyId: string;
  studyVersion: number;
  shareId: string;
  bodyJson: string;
  bodyHash: string;
  createdAt: number;
}

const Row = z
  .object({
    id: z.string(),
    user_id: z.string(),
    study_id: z.string(),
    study_version: z.number().int(),
    share_id: z.string(),
    body_json: z.string(),
    body_hash: z.string(),
    created_at: z.number().int(),
  })
  .transform(
    (r): FindingsRow => ({
      id: r.id,
      userId: r.user_id,
      studyId: r.study_id,
      studyVersion: r.study_version,
      shareId: r.share_id,
      bodyJson: r.body_json,
      bodyHash: r.body_hash,
      createdAt: r.created_at,
    }),
  );

export interface FindingsDao {
  insert(row: FindingsRow): SqlStatement;
  get(userId: string, id: string): Promise<FindingsRow | null>;
  /** The public read: by share id alone, so callers must expose nothing but the body. */
  getByShare(shareId: string): Promise<FindingsRow | null>;
  listByStudy(userId: string, studyId: string): Promise<FindingsRow[]>;
}

class Findings implements FindingsDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: FindingsRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO findings (id, user_id, study_id, study_version, share_id, body_json, body_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(r.id, r.userId, r.studyId, r.studyVersion, r.shareId, r.bodyJson, r.bodyHash, r.createdAt);
  }

  async get(userId: string, id: string): Promise<FindingsRow | null> {
    return parseOptionalRow("findings", Row, await this.db.prepare("SELECT * FROM findings WHERE user_id = ? AND id = ?").bind(userId, id).first());
  }

  async getByShare(shareId: string): Promise<FindingsRow | null> {
    return parseOptionalRow("findings", Row, await this.db.prepare("SELECT * FROM findings WHERE share_id = ?").bind(shareId).first());
  }

  async listByStudy(userId: string, studyId: string): Promise<FindingsRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM findings WHERE user_id = ? AND study_id = ? ORDER BY created_at DESC").bind(userId, studyId).all();
    return parseRows("findings", Row, results);
  }
}

export const newFindingsDao = (db: SqlDb): FindingsDao => new Findings(db);
