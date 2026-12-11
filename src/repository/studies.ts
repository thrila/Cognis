import type { SqlDb } from "../dao/db.js";
import { newFindingsDao, type FindingsDao, type FindingsRow } from "../dao/findings.js";
import { newStudyRunDao, type StudyRunDao, type StudyRunRow } from "../dao/study-runs.js";
import { newStudyDao, type StudyDao } from "../dao/studies.js";

export type { FindingsRow } from "../dao/findings.js";
export type { StudyRunRow } from "../dao/study-runs.js";
export type { NewStudy, StudyRow } from "../dao/studies.js";

// Studies, the runs that belong to them, and their published findings.

export interface StudyRepository {
  createVersion: StudyDao["insertNextVersion"];
  get: StudyDao["get"];
  listLatest: StudyDao["listLatest"];
  runsOf: StudyRunDao["listByStudy"];
  /** False when the run already belongs to a study. */
  addRun(row: StudyRunRow): Promise<boolean>;
  addFindings(row: FindingsRow): Promise<void>;
  getFindings: FindingsDao["get"];
  findingsByShare: FindingsDao["getByShare"];
  findingsOf: FindingsDao["listByStudy"];
}

class Studies implements StudyRepository {
  private readonly studies: StudyDao;
  private readonly runs: StudyRunDao;
  private readonly findings: FindingsDao;

  constructor(db: SqlDb) {
    this.studies = newStudyDao(db);
    this.runs = newStudyRunDao(db);
    this.findings = newFindingsDao(db);
  }

  createVersion: StudyDao["insertNextVersion"] = (row) => this.studies.insertNextVersion(row);
  get: StudyDao["get"] = (userId, id, version) => this.studies.get(userId, id, version);
  listLatest: StudyDao["listLatest"] = (userId) => this.studies.listLatest(userId);
  runsOf: StudyRunDao["listByStudy"] = (id, version) => this.runs.listByStudy(id, version);
  getFindings: FindingsDao["get"] = (userId, id) => this.findings.get(userId, id);
  findingsByShare: FindingsDao["getByShare"] = (shareId) => this.findings.getByShare(shareId);
  findingsOf: FindingsDao["listByStudy"] = (userId, studyId) => this.findings.listByStudy(userId, studyId);

  async addRun(row: StudyRunRow): Promise<boolean> {
    return (await this.runs.insert(row).run()).meta.changes === 1;
  }

  async addFindings(row: FindingsRow): Promise<void> {
    await this.findings.insert(row).run();
  }
}

export const newStudyRepository = (db: SqlDb): StudyRepository => new Studies(db);
