import type { SqlDb } from "../dao/db.js";
import { newRunDao, type NewRun, type RunDao, type RunRow } from "../dao/runs.js";

export type { NewRun, RunRow } from "../dao/runs.js";

// Units of work on runs. Plain reads come straight from the DAO; writes that the caller must
// know succeeded return a boolean from the row count.

export type RunReads = Pick<RunDao, "get" | "exists" | "getByIdempotencyKey" | "listRecent" | "countLineage" | "countByStrategy" | "countLive">;

export interface RunRepository extends RunReads {
  /**
   * Inserts the run. False when this user already used the idempotency key (MN-RU-3), or when
   * it is a live run and the user already has maxLive live runs open (MN-API-4).
   */
  create(row: NewRun, maxLive: number): Promise<boolean>;
  complete(id: string, reportJson: string, reportHash: string, at: number, toTick: number | null): Promise<boolean>;
  fail(id: string, error: string, at: number): Promise<boolean>;
  anchor(id: string, tx: string): Promise<boolean>;
  archiveAll(userId: string): Promise<number>;
}

class Runs implements RunRepository {
  private readonly dao: RunDao;

  constructor(db: SqlDb) {
    this.dao = newRunDao(db);
  }

  get(userId: string, id: string): Promise<RunRow | null> {
    return this.dao.get(userId, id);
  }

  exists(id: string): Promise<boolean> {
    return this.dao.exists(id);
  }

  getByIdempotencyKey(userId: string, key: string): Promise<RunRow | null> {
    return this.dao.getByIdempotencyKey(userId, key);
  }

  listRecent(userId: string, limit: number): Promise<RunRow[]> {
    return this.dao.listRecent(userId, limit);
  }

  countLineage(userId: string, strategyId: string, tapeId: string, scenarioKey: string): Promise<number> {
    return this.dao.countLineage(userId, strategyId, tapeId, scenarioKey);
  }

  countByStrategy(userId: string, strategyId: string): Promise<number> {
    return this.dao.countByStrategy(userId, strategyId);
  }

  async create(row: NewRun, maxLive: number): Promise<boolean> {
    return (await this.dao.insert(row, maxLive).run()).meta.changes === 1;
  }

  countLive(userId: string): Promise<number> {
    return this.dao.countLive(userId);
  }

  async complete(id: string, reportJson: string, reportHash: string, at: number, toTick: number | null): Promise<boolean> {
    return (await this.dao.finish(id, reportJson, reportHash, at, toTick).run()).meta.changes === 1;
  }

  async fail(id: string, error: string, at: number): Promise<boolean> {
    return (await this.dao.fail(id, error, at).run()).meta.changes === 1;
  }

  async anchor(id: string, tx: string): Promise<boolean> {
    return (await this.dao.setDevnetTx(id, tx).run()).meta.changes === 1;
  }

  async archiveAll(userId: string): Promise<number> {
    return (await this.dao.archiveAll(userId).run()).meta.changes;
  }
}

export const newRunRepository = (db: SqlDb): RunRepository => new Runs(db);
