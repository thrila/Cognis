import { z } from "zod";
import type { SqlDb } from "./db.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

// Playbooks are versioned like strategies: no UPDATE here, an edit inserts the next version.

export interface PlaybookRow {
  id: string;
  version: number;
  userId: string;
  name: string;
  symbol: string;
  specJson: string;
  createdBy: string;
  createdAt: number;
}
const Proof = z
  .object({ id: z.string(), user_id: z.string(), playbook_id: z.string(), version: z.number().int(), program: z.string(), policy_json: z.string(), passed: z.number().int(), opened: z.number().int(), result_json: z.string(), created_at: z.number().int() })
  .transform((r) => ({ id: r.id, userId: r.user_id, playbookId: r.playbook_id, version: r.version, program: r.program, policyJson: r.policy_json, passed: r.passed === 1, opened: r.opened === 1, resultJson: r.result_json, createdAt: r.created_at }));
export type ProofRow = z.output<typeof Proof>;

const Row = z
  .object({ id: z.string(), version: z.number().int().min(1), user_id: z.string(), name: z.string(), symbol: z.string(), spec_json: z.string(), created_by: z.string(), created_at: z.number().int() })
  .transform((r): PlaybookRow => ({ id: r.id, version: r.version, userId: r.user_id, name: r.name, symbol: r.symbol, specJson: r.spec_json, createdBy: r.created_by, createdAt: r.created_at }));
const Inserted = z.object({ version: z.number().int().min(1) });

export interface PlaybookDao {
  insertNextVersion(row: Omit<PlaybookRow, "version">): Promise<number>;
  get(userId: string, id: string, version: number | null): Promise<PlaybookRow | null>;
  listLatest(userId: string): Promise<PlaybookRow[]>;
  saveProof(row: ProofRow): Promise<void>;
  /** The latest validation of a version on a program. */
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

class Playbooks implements PlaybookDao {
  constructor(private readonly db: SqlDb) {}

  async insertNextVersion(r: Omit<PlaybookRow, "version">): Promise<number> {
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

  async saveProof(r: ProofRow): Promise<void> {
    await this.db
      .prepare("INSERT INTO playbook_proofs (id, user_id, playbook_id, version, program, policy_json, passed, opened, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(r.id, r.userId, r.playbookId, r.version, r.program, r.policyJson, r.passed ? 1 : 0, r.opened ? 1 : 0, r.resultJson, r.createdAt)
      .run();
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
