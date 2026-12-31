import type { SqlDb } from "../dao/db.js";
import { StrategyLogDao, type Followed, type LogQuery } from "../dao/strategy-log.js";
import type { KeptStep, LogStep } from "../model/steps.js";

// A strategy's log, read and added to by its owner. Cognis's own steps are written with the
// state they describe, by the repositories that keep that state.

export type { Followed, LogQuery, RunStep } from "../dao/strategy-log.js";

const tableOf = (run: string): "hunts" | "deployments" | "copies" => (run.startsWith("hunt_") ? "hunts" : run.startsWith("copy_") ? "copies" : "deployments");

export class StrategyLogRepository {
  private readonly dao: StrategyLogDao;
  constructor(private readonly db: SqlDb) {
    this.dao = new StrategyLogDao(db);
  }

  owns = async (userId: string, run: string): Promise<boolean> => (await this.db.prepare(`SELECT 1 AS x FROM ${tableOf(run)} WHERE id = ? AND user_id = ?`).bind(run, userId).first()) !== null;
  read = (run: string, q: LogQuery): Promise<KeptStep[]> => this.dao.read(run, q);
  newest = (): Promise<number> => this.dao.newest();
  follow = (userId: string, run: string | null, after: number, limit: number): Promise<Followed> => this.dao.follow(userId, run, after, limit);
  written = (run: string, since: number): Promise<number> => this.dao.written(run, since);

  /** One statement decides: the run is this user's and running, and fewer than `most` were added since `since`. */
  async add(userId: string, run: string, at: number, by: string, step: LogStep, since: number, most: number): Promise<boolean> {
    const guard = {
      sql: `EXISTS (SELECT 1 FROM ${tableOf(run)} WHERE id = ? AND user_id = ? AND status = 'active') AND (SELECT COUNT(*) FROM strategy_log WHERE run_id = ? AND at >= ? AND written_by <> 'cognis') < ?`,
      values: [run, userId, run, since, most],
    };
    const [done] = await this.db.batch([this.dao.insert(run, at, by, [step], guard), this.dao.prune(run)]);
    return done?.meta.changes === 1;
  }
}
