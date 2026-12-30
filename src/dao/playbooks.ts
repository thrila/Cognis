import { z } from "zod";
import type { SqlDb } from "./db.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

// Playbooks are versioned like strategies: an edit inserts the next version. Only a version's stage is
// ever updated, one step along the path (SPEC.md "Locked phases"); triggers in 0021_stages.sql refuse the rest.

export const STAGES = ["test", "validating", "failed", "paper", "live"] as const;
export type Stage = (typeof STAGES)[number];
/** The newest tests kept of one version. */
export const KEPT_TESTS = 100;

export interface PlaybookRow {
  id: string;
  version: number;
  userId: string;
  name: string;
  symbol: string;
  specJson: string;
  createdBy: string;
  createdAt: number;
  stage: Stage;
  /** The program it was last validated on. */
  stageProgram: string | null;
}
export type NewPlaybook = Omit<PlaybookRow, "version" | "stage" | "stageProgram">;

const TestHead = z
  .object({ id: z.string(), playbook_id: z.string(), version: z.number().int(), program: z.string(), fingerprint: z.string(), summary_json: z.string(), replayable: z.number().int(), times: z.number().int(), created_at: z.number().int(), last_at: z.number().int() })
  .transform((r) => ({ id: r.id, playbookId: r.playbook_id, version: r.version, program: r.program, fingerprint: r.fingerprint, summaryJson: r.summary_json, replayable: r.replayable === 1, times: r.times, createdAt: r.created_at, lastAt: r.last_at }));
export type TestHeadRow = z.output<typeof TestHead>;
const TestFull = z.object({ result_json: z.string(), record_json: z.string().nullable() });
export interface NewTest {
  id: string;
  userId: string;
  playbookId: string;
  version: number;
  program: string;
  fingerprint: string;
  summaryJson: string;
  resultJson: string;
  recordJson: string | null;
  at: number;
}
const Proof = z
  .object({ id: z.string(), user_id: z.string(), playbook_id: z.string(), version: z.number().int(), program: z.string(), policy_json: z.string(), passed: z.number().int(), opened: z.number().int(), result_json: z.string(), created_at: z.number().int() })
  .transform((r) => ({ id: r.id, userId: r.user_id, playbookId: r.playbook_id, version: r.version, program: r.program, policyJson: r.policy_json, passed: r.passed === 1, opened: r.opened === 1, resultJson: r.result_json, createdAt: r.created_at }));
export type ProofRow = z.output<typeof Proof>;

const Row = z
  .object({ id: z.string(), version: z.number().int().min(1), user_id: z.string(), name: z.string(), symbol: z.string(), spec_json: z.string(), created_by: z.string(), created_at: z.number().int(), stage: z.enum(STAGES), stage_program: z.string().nullable() })
  .transform((r): PlaybookRow => ({ id: r.id, version: r.version, userId: r.user_id, name: r.name, symbol: r.symbol, specJson: r.spec_json, createdBy: r.created_by, createdAt: r.created_at, stage: r.stage, stageProgram: r.stage_program }));
const Inserted = z.object({ version: z.number().int().min(1) });

export interface PlaybookDao {
  insertNextVersion(row: NewPlaybook): Promise<number>;
  get(userId: string, id: string, version: number | null): Promise<PlaybookRow | null>;
  listLatest(userId: string): Promise<PlaybookRow[]>;
  /** Every version of one playbook, newest first. */
  versions(userId: string, id: string): Promise<PlaybookRow[]>;
  /** Versions past their tests, to tell a draft that is one of them (MN-LP-3). */
  locked(userId: string): Promise<{ id: string; version: number; specJson: string }[]>;
  /** Locks a version for validation. False: it has already passed. */
  beginValidation(userId: string, id: string, version: number): Promise<boolean>;
  /** Keeps the outcome and moves the stage, both or neither. False: another validation of it ended first. */
  settle(row: ProofRow): Promise<boolean>;
  proofs(userId: string, playbookId: string): Promise<ProofRow[]>;
  /** Keeps a test, or counts it again. False: the version is locked. */
  saveTest(t: NewTest): Promise<boolean>;
  tests(userId: string, playbookId: string): Promise<TestHeadRow[]>;
  test(userId: string, id: string): Promise<(TestHeadRow & { resultJson: string; recordJson: string | null }) | null>;
  /** The program each version was validated on: a pass before a miss, then the newest. */
  provenOn(userId: string): Promise<ReadonlyMap<string, string>>;
  proof(userId: string, playbookId: string, version: number, program: string): Promise<ProofRow | null>;
  /** When the unbroken row of passes that ends in this proof began: same guardrails, no miss between (MN-VAL-2). */
  passingSince(p: ProofRow): Promise<number>;
  /** The playbook a deployment runs: its owner's, or on paper one they were given access to (MN-LB-2). */
  runnable(userId: string, id: string, version: number, mode: string): Promise<PlaybookRow | null>;
  /** How often the sealed piece was played for any version of a playbook. */
  timesOpened(userId: string, playbookId: string): Promise<number>;
}

const HEAD = "id, playbook_id, version, program, fingerprint, summary_json, record_json IS NOT NULL AS replayable, times, created_at, last_at";

class Playbooks implements PlaybookDao {
  constructor(private readonly db: SqlDb) {}

  async insertNextVersion(r: NewPlaybook): Promise<number> {
    // As in strategies: another owner's id picks version 1 and the primary key refuses it.
    const out = await this.db
      .prepare(
        `INSERT INTO playbooks (id, version, user_id, name, symbol, spec_json, created_by, created_at)
         SELECT ?, COALESCE(MAX(version), 0) + 1, ?, ?, ?, ?, ?, ? FROM playbooks WHERE id = ? AND user_id = ?
         RETURNING version`,
      )
      .bind(r.id, r.userId, r.name, r.symbol, r.specJson, r.createdBy, r.createdAt, r.id, r.userId)
      .first();
    return parseRow("playbooks", Inserted, out).version;
  }

  async get(userId: string, id: string, version: number | null): Promise<PlaybookRow | null> {
    const stmt =
      version === null
        ? this.db.prepare("SELECT * FROM playbooks WHERE user_id = ? AND id = ? ORDER BY version DESC LIMIT 1").bind(userId, id)
        : this.db.prepare("SELECT * FROM playbooks WHERE user_id = ? AND id = ? AND version = ?").bind(userId, id, version);
    return parseOptionalRow("playbooks", Row, await stmt.first());
  }

  async runnable(userId: string, id: string, version: number, mode: string): Promise<PlaybookRow | null> {
    const own = await this.get(userId, id, version);
    if (own !== null || mode !== "paper") return own;
    const row = await this.db
      .prepare("SELECT p.* FROM playbooks p JOIN listings l ON l.playbook_id = p.id AND l.version = p.version JOIN listing_access a ON a.listing_id = l.id WHERE p.id = ? AND p.version = ? AND a.user_id = ? AND a.status = 'granted' LIMIT 1")
      .bind(id, version, userId)
      .first();
    return parseOptionalRow("playbooks", Row, row);
  }

  async listLatest(userId: string): Promise<PlaybookRow[]> {
    const { results } = await this.db
      .prepare("SELECT p.* FROM playbooks p WHERE p.user_id = ? AND p.version = (SELECT MAX(version) FROM playbooks WHERE id = p.id) ORDER BY p.created_at DESC LIMIT 200")
      .bind(userId)
      .all();
    return parseRows("playbooks", Row, results);
  }

  async versions(userId: string, id: string): Promise<PlaybookRow[]> {
    return parseRows("playbooks", Row, (await this.db.prepare("SELECT * FROM playbooks WHERE user_id = ? AND id = ? ORDER BY version DESC LIMIT 200").bind(userId, id).all()).results);
  }

  async locked(userId: string): Promise<{ id: string; version: number; specJson: string }[]> {
    const { results } = await this.db.prepare("SELECT id, version, spec_json FROM playbooks WHERE user_id = ? AND stage <> 'test' ORDER BY created_at DESC LIMIT 500").bind(userId).all();
    return parseRows("playbooks", z.object({ id: z.string(), version: z.number().int(), spec_json: z.string() }).transform((r) => ({ id: r.id, version: r.version, specJson: r.spec_json })), results);
  }

  async beginValidation(userId: string, id: string, version: number): Promise<boolean> {
    const r = await this.db.prepare("UPDATE playbooks SET stage = 'validating' WHERE user_id = ? AND id = ? AND version = ? AND stage IN ('test', 'failed', 'validating')").bind(userId, id, version).run();
    return r.meta.changes === 1;
  }

  async settle(r: ProofRow): Promise<boolean> {
    const [kept] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO playbook_proofs (id, user_id, playbook_id, version, program, policy_json, passed, opened, result_json, created_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM playbooks WHERE user_id = ? AND id = ? AND version = ? AND stage = 'validating')`,
        )
        .bind(r.id, r.userId, r.playbookId, r.version, r.program, r.policyJson, r.passed ? 1 : 0, r.opened ? 1 : 0, r.resultJson, r.createdAt, r.userId, r.playbookId, r.version),
      this.db.prepare("UPDATE playbooks SET stage = ?, stage_program = ? WHERE user_id = ? AND id = ? AND version = ? AND stage = 'validating'").bind(r.passed ? "paper" : "failed", r.program, r.userId, r.playbookId, r.version),
    ]);
    return kept?.meta.changes === 1;
  }

  async proofs(userId: string, playbookId: string): Promise<ProofRow[]> {
    return parseRows("playbook_proofs", Proof, (await this.db.prepare("SELECT * FROM playbook_proofs WHERE user_id = ? AND playbook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200").bind(userId, playbookId).all()).results);
  }

  async saveTest(t: NewTest): Promise<boolean> {
    const [kept] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO playbook_tests (id, user_id, playbook_id, version, program, fingerprint, summary_json, result_json, record_json, created_at, last_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM playbooks WHERE user_id = ? AND id = ? AND version = ? AND stage = 'test')
           ON CONFLICT (playbook_id, version, fingerprint) DO UPDATE SET times = times + 1, last_at = excluded.last_at`,
        )
        .bind(t.id, t.userId, t.playbookId, t.version, t.program, t.fingerprint, t.summaryJson, t.resultJson, t.recordJson, t.at, t.at, t.userId, t.playbookId, t.version),
      this.db
        .prepare("DELETE FROM playbook_tests WHERE user_id = ?1 AND playbook_id = ?2 AND version = ?3 AND id NOT IN (SELECT id FROM playbook_tests WHERE user_id = ?1 AND playbook_id = ?2 AND version = ?3 ORDER BY last_at DESC, rowid DESC LIMIT ?4)")
        .bind(t.userId, t.playbookId, t.version, KEPT_TESTS),
    ]);
    return kept?.meta.changes === 1;
  }

  async tests(userId: string, playbookId: string): Promise<TestHeadRow[]> {
    const { results } = await this.db.prepare(`SELECT ${HEAD} FROM playbook_tests WHERE user_id = ? AND playbook_id = ? ORDER BY last_at DESC, rowid DESC LIMIT 500`).bind(userId, playbookId).all();
    return parseRows("playbook_tests", TestHead, results);
  }

  async test(userId: string, id: string): Promise<(TestHeadRow & { resultJson: string; recordJson: string | null }) | null> {
    const row = await this.db.prepare(`SELECT ${HEAD}, result_json, record_json FROM playbook_tests WHERE user_id = ? AND id = ?`).bind(userId, id).first();
    const head = parseOptionalRow("playbook_tests", TestHead, row);
    const full = parseOptionalRow("playbook_tests", TestFull, row);
    return head === null || full === null ? null : { ...head, resultJson: full.result_json, recordJson: full.record_json };
  }

  async provenOn(userId: string): Promise<ReadonlyMap<string, string>> {
    const rows = await this.db.prepare("SELECT playbook_id, version, program FROM playbook_proofs WHERE user_id = ? ORDER BY passed DESC, created_at DESC, rowid DESC LIMIT 1000").bind(userId).all();
    const out = new Map<string, string>();
    for (const r of rows.results) {
      const p = parseRow("playbook_proofs", z.object({ playbook_id: z.string(), version: z.number().int(), program: z.string() }), r);
      const key = `${p.playbook_id}@${String(p.version)}`;
      if (!out.has(key)) out.set(key, p.program);
    }
    return out;
  }
  async passingSince(p: ProofRow): Promise<number> {
    const same = "user_id = ?1 AND playbook_id = ?2 AND version = ?3 AND program = ?4";
    const row = await this.db
      .prepare(`SELECT MIN(created_at) AS since FROM playbook_proofs WHERE ${same} AND created_at > COALESCE((SELECT MAX(created_at) FROM playbook_proofs WHERE ${same} AND (passed = 0 OR policy_json <> ?5)), -1)`)
      .bind(p.userId, p.playbookId, p.version, p.program, p.policyJson)
      .first();
    // Nothing found means a break in the same millisecond as this proof: count from the proof itself.
    return parseRow("playbook_proofs", z.object({ since: z.number().int().nullable() }), row).since ?? p.createdAt;
  }
  async proof(userId: string, playbookId: string, version: number, program: string): Promise<ProofRow | null> {
    const row = await this.db.prepare("SELECT * FROM playbook_proofs WHERE user_id = ? AND playbook_id = ? AND version = ? AND program = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(userId, playbookId, version, program).first();
    return parseOptionalRow("playbook_proofs", Proof, row);
  }

  async timesOpened(userId: string, playbookId: string): Promise<number> {
    const row = await this.db.prepare("SELECT COUNT(*) AS n FROM playbook_proofs WHERE user_id = ? AND playbook_id = ? AND opened = 1").bind(userId, playbookId).first();
    return parseRow("playbook_proofs", z.object({ n: z.number().int() }), row).n;
  }
}

export const newPlaybookDao = (db: SqlDb): PlaybookDao => new Playbooks(db);
