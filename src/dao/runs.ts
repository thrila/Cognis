import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

export const RUN_STATUSES = ["running", "done", "failed", "archived"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface RunRow {
  id: string;
  userId: string;
  strategyId: string;
  strategyVersion: number;
  scenarioId: string | null;
  scenarioVersion: number | null;
  preset: string | null;
  tapeId: string;
  seed: string;
  settingsJson: string;
  status: RunStatus;
  idempotencyKey: string | null;
  reportJson: string | null;
  reportHash: string | null;
  error: string | null;
  devnetTx: string | null;
  createdAt: number;
  finishedAt: number | null;
  /** A live run's first tick; null for a run over the whole tape. */
  fromTick: number | null;
  /** A live run's last tick, set when it finishes. */
  toTick: number | null;
}

const Row = z
  .object({
    id: z.string(),
    user_id: z.string(),
    strategy_id: z.string(),
    strategy_version: z.number().int(),
    scenario_id: z.string().nullable(),
    scenario_version: z.number().int().nullable(),
    preset: z.string().nullable(),
    tape_id: z.string(),
    seed: z.string().regex(/^\d+$/),
    settings_json: z.string(),
    status: z.enum(RUN_STATUSES),
    idempotency_key: z.string().nullable(),
    report_json: z.string().nullable(),
    report_hash: z.string().nullable(),
    error: z.string().nullable(),
    devnet_tx: z.string().nullable(),
    created_at: z.number().int(),
    finished_at: z.number().int().nullable(),
    from_tick: z.number().int().min(0).nullable(),
    to_tick: z.number().int().min(0).nullable(),
  })
  .transform(
    (r): RunRow => ({
      id: r.id,
      userId: r.user_id,
      strategyId: r.strategy_id,
      strategyVersion: r.strategy_version,
      scenarioId: r.scenario_id,
      scenarioVersion: r.scenario_version,
      preset: r.preset,
      tapeId: r.tape_id,
      seed: r.seed,
      settingsJson: r.settings_json,
      status: r.status,
      idempotencyKey: r.idempotency_key,
      reportJson: r.report_json,
      reportHash: r.report_hash,
      error: r.error,
      devnetTx: r.devnet_tx,
      createdAt: r.created_at,
      finishedAt: r.finished_at,
      fromTick: r.from_tick,
      toTick: r.to_tick,
    }),
  );

export type NewRun = Omit<RunRow, "status" | "reportJson" | "reportHash" | "error" | "devnetTx" | "finishedAt" | "toTick">;

const Count = z.object({ n: z.number().int() });

export interface RunDao {
  /**
   * Inserts a running run. MN-RU-3: with an idempotency key already used by this user, the
   * insert does nothing (changes = 0) and the earlier run stands. A live run (fromTick set) is
   * also not inserted when the user already has maxLive live runs open.
   */
  insert(row: NewRun, maxLive: number): SqlStatement;
  get(userId: string, id: string): Promise<RunRow | null>;
  /** Whether a row exists for this run id, any owner. Used by lease reconciliation. */
  exists(id: string): Promise<boolean>;
  getByIdempotencyKey(userId: string, key: string): Promise<RunRow | null>;
  listRecent(userId: string, limit: number): Promise<RunRow[]>;
  /** Runs of one strategy (any version) on one tape and scenario: the over-fitting warning. */
  countLineage(userId: string, strategyId: string, tapeId: string, scenarioKey: string): Promise<number>;
  /** Every run of a strategy by this user, archived ones included (search effort, MN-SD-6). */
  countByStrategy(userId: string, strategyId: string): Promise<number>;
  /** Live runs of this user still running: the cap on open forward tests. */
  countLive(userId: string): Promise<number>;
  /**
   * Only a running run can finish; a finished report is never overwritten (MN-RP-3). toTick
   * closes a live run's window and is null for every other run.
   */
  finish(id: string, reportJson: string, reportHash: string, at: number, toTick: number | null): SqlStatement;
  fail(id: string, error: string, at: number): SqlStatement;
  /** Records the devnet anchor once; a second anchor never replaces the first. */
  setDevnetTx(id: string, tx: string): SqlStatement;
  archiveAll(userId: string): SqlStatement;
}

class Runs implements RunDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: NewRun, maxLive: number): SqlStatement {
    // A live run is inserted only while the user has fewer than maxLive open: the count and the
    // insert are one statement, so concurrent starts cannot both pass the check (MN-API-4).
    return this.db
      .prepare(
        `INSERT INTO runs (id, user_id, strategy_id, strategy_version, scenario_id, scenario_version, preset, tape_id, seed,
                           settings_json, status, idempotency_key, created_at, from_tick)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?
         WHERE ? IS NULL OR (SELECT COUNT(*) FROM runs WHERE user_id = ? AND status = 'running' AND from_tick IS NOT NULL) < ?
         ON CONFLICT (user_id, idempotency_key) DO NOTHING`,
      )
      .bind(r.id, r.userId, r.strategyId, r.strategyVersion, r.scenarioId, r.scenarioVersion, r.preset, r.tapeId, r.seed, r.settingsJson, r.idempotencyKey, r.createdAt, r.fromTick, r.fromTick, r.userId, maxLive);
  }

  async get(userId: string, id: string): Promise<RunRow | null> {
    return parseOptionalRow("runs", Row, await this.db.prepare("SELECT * FROM runs WHERE user_id = ? AND id = ?").bind(userId, id).first());
  }

  async exists(id: string): Promise<boolean> {
    return (await this.db.prepare("SELECT 1 AS one FROM runs WHERE id = ?").bind(id).first()) !== null;
  }

  async getByIdempotencyKey(userId: string, key: string): Promise<RunRow | null> {
    const row = await this.db.prepare("SELECT * FROM runs WHERE user_id = ? AND idempotency_key = ?").bind(userId, key).first();
    return parseOptionalRow("runs", Row, row);
  }

  async listRecent(userId: string, limit: number): Promise<RunRow[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM runs WHERE user_id = ? AND status <> 'archived' ORDER BY created_at DESC, id LIMIT ?")
      .bind(userId, limit)
      .all();
    return parseRows("runs", Row, results);
  }

  async countLineage(userId: string, strategyId: string, tapeId: string, scenarioKey: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM runs
         WHERE user_id = ? AND strategy_id = ? AND tape_id = ? AND COALESCE(scenario_id, preset, '') = ?`,
      )
      .bind(userId, strategyId, tapeId, scenarioKey)
      .first();
    return parseRow("runs", Count, row).n;
  }

  async countByStrategy(userId: string, strategyId: string): Promise<number> {
    const row = await this.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE user_id = ? AND strategy_id = ?").bind(userId, strategyId).first();
    return parseRow("runs", Count, row).n;
  }

  async countLive(userId: string): Promise<number> {
    const row = await this.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE user_id = ? AND status = 'running' AND from_tick IS NOT NULL").bind(userId).first();
    return parseRow("runs", Count, row).n;
  }

  finish(id: string, reportJson: string, reportHash: string, at: number, toTick: number | null): SqlStatement {
    return this.db
      .prepare("UPDATE runs SET status = 'done', report_json = ?, report_hash = ?, finished_at = ?, to_tick = ? WHERE id = ? AND status = 'running'")
      .bind(reportJson, reportHash, at, toTick, id);
  }

  fail(id: string, error: string, at: number): SqlStatement {
    return this.db.prepare("UPDATE runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'").bind(error, at, id);
  }

  setDevnetTx(id: string, tx: string): SqlStatement {
    return this.db.prepare("UPDATE runs SET devnet_tx = ? WHERE id = ? AND status = 'done' AND devnet_tx IS NULL").bind(tx, id);
  }

  archiveAll(userId: string): SqlStatement {
    return this.db.prepare("UPDATE runs SET status = 'archived' WHERE user_id = ? AND status IN ('done', 'failed')").bind(userId);
  }
}

export const newRunDao = (db: SqlDb): RunDao => new Runs(db);
