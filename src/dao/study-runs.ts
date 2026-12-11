import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

export interface StudyRunRow {
  runId: string;
  studyId: string;
  studyVersion: number;
  role: "tune" | "test";
}

const Row = z
  .object({ run_id: z.string(), study_id: z.string(), study_version: z.number().int(), role: z.enum(["tune", "test"]) })
  .transform((r): StudyRunRow => ({ runId: r.run_id, studyId: r.study_id, studyVersion: r.study_version, role: r.role }));

export interface StudyRunDao {
  /** A run joins at most one study; a second insert for the same run changes nothing. */
  insert(row: StudyRunRow): SqlStatement;
  listByStudy(studyId: string, version: number): Promise<StudyRunRow[]>;
}

class StudyRuns implements StudyRunDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: StudyRunRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO study_runs (run_id, study_id, study_version, role) VALUES (?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING")
      .bind(r.runId, r.studyId, r.studyVersion, r.role);
  }

  async listByStudy(studyId: string, version: number): Promise<StudyRunRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM study_runs WHERE study_id = ? AND study_version = ? ORDER BY run_id").bind(studyId, version).all();
    return parseRows("study_runs", Row, results);
  }
}

export const newStudyRunDao = (db: SqlDb): StudyRunDao => new StudyRuns(db);
