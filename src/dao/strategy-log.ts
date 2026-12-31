import { z } from "zod";
import { COGNIS, MAX_KEPT, STEP_KINDS, type KeptStep, type LogStep } from "../model/steps.js";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// Strategy logs in D1. Steps go in as one statement, guarded by whatever guards the write they
// belong to, so they are kept with it or not at all (MN-LG-3).

const text = <T>(schema: z.ZodType<T>) => z.string().transform((s): T => schema.parse(JSON.parse(s)));
const Row = z
  .object({ id: z.number().int(), at: z.number().int(), kind: z.enum(STEP_KINDS), name: z.string(), text: z.string(), symbol: z.string().nullable(), bar: z.number().int().nullable(), thread: z.string().nullable(), signals: text(z.array(z.string())), vals: text(z.record(z.string(), z.number())), written_by: z.string() })
  .transform(({ vals, written_by, ...r }): KeptStep => ({ ...r, values: vals, by: written_by }));

const RunRow = Row.in.extend({ run: z.string() }).transform(({ vals, written_by, ...r }): RunStep => ({ ...r, values: vals, by: written_by }));
export type RunStep = KeptStep & { readonly run: string };
const Cut = z.object({ run: z.string(), up_to: z.number().int() });
/** How a running strategy stands: the last price it saw and what its account was worth. Prices 1e-8 USD; equity 1e-6 USD, or lamports for tokens. */
const Mark = z.object({ run: z.string(), status: z.string(), at: z.number().int().nullable(), price: z.string().nullable(), equity: z.string().nullable() });
export interface Followed {
  readonly steps: readonly RunStep[];
  readonly cuts: readonly z.output<typeof Cut>[];
  readonly marks: readonly z.output<typeof Mark>[];
}

export interface LogQuery {
  readonly limit: number;
  readonly before?: number | undefined;
  readonly thread?: string | undefined;
  readonly symbol?: string | undefined;
  readonly kind?: string | undefined;
}

export class StrategyLogDao {
  constructor(private readonly db: SqlDb) {}

  /** `guard` is a condition on the run, with its values. Nothing is kept unless it holds. */
  insert(runId: string, at: number, by: string, steps: readonly LogStep[], guard: { readonly sql: string; readonly values: readonly (string | number)[] }): SqlStatement {
    const rows = JSON.stringify(steps.map((s) => ({ ...s, signals: JSON.stringify(s.signals), values: JSON.stringify(s.values) })));
    const get = (k: string): string => `json_extract(value, '$.${k}')`;
    return this.db
      .prepare(`INSERT INTO strategy_log (run_id, at, kind, name, text, symbol, bar, thread, signals, vals, written_by) SELECT ?, ?, ${["kind", "name", "text", "symbol", "bar", "thread", "signals", "values"].map(get).join(", ")}, ? FROM json_each(?) WHERE ${guard.sql} ORDER BY key`)
      .bind(runId, at, by, rows, ...guard.values);
  }
  /** Keeps the newest (MN-LG-4). */
  prune(runId: string): SqlStatement {
    return this.db.prepare(`DELETE FROM strategy_log WHERE run_id = ? AND id <= (SELECT id FROM strategy_log WHERE run_id = ? ORDER BY id DESC LIMIT 1 OFFSET ${String(MAX_KEPT)})`).bind(runId, runId);
  }
  /** Newest first. */
  async read(runId: string, q: LogQuery): Promise<KeptStep[]> {
    const where = ["run_id = ?"];
    const values: (string | number)[] = [runId];
    const add = (sql: string, v: string | number | undefined): void => {
      if (v === undefined) return;
      where.push(sql);
      values.push(v);
    };
    add("id < ?", q.before);
    add("thread = ?", q.thread);
    add("symbol = ?", q.symbol);
    add("kind = ?", q.kind);
    const { results } = await this.db.prepare(`SELECT id, at, kind, name, text, symbol, bar, thread, signals, vals, written_by FROM strategy_log WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`).bind(...values, q.limit).all();
    return parseRows("strategy_log", Row, results);
  }
  /** The newest step anyone's run has written: where a reader who asks for "from now on" starts. */
  async newest(): Promise<number> {
    return parseOptionalRow("sqlite_sequence", z.object({ seq: z.number().int() }), await this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'strategy_log'").first())?.seq ?? 0;
  }
  /**
   * What followed step `after` in this user's runs, oldest first, with the runs whose log was cut
   * past it and how each running one stands. The cuts are read after the steps: a step cut before
   * the steps were read is then always among them, and one cut in between is at worst named twice.
   */
  async follow(userId: string, run: string | null, after: number, limit: number): Promise<Followed> {
    const mine = "(SELECT id FROM deployments WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2) UNION ALL SELECT id FROM hunts WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2) UNION ALL SELECT id FROM copies WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2))";
    const steps = await this.db.prepare(`SELECT id, run_id AS run, at, kind, name, text, symbol, bar, thread, signals, vals, written_by FROM strategy_log WHERE run_id IN ${mine} AND id > ?3 ORDER BY id LIMIT ?4`).bind(userId, run, after, limit).all();
    const cuts = await this.db.prepare(`SELECT run_id AS run, up_to FROM strategy_log_trimmed WHERE run_id IN ${mine} AND up_to > ?3 ORDER BY up_to`).bind(userId, run, after).all();
    const marks = await this.db
      .prepare(
        `SELECT id AS run, status, json_extract(state_json, '$.seen.at') AS at, json_extract(state_json, '$.seen.price') AS price, json_extract(state_json, '$.seen.equity') AS equity FROM deployments WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2) AND status IN ('active', 'stopping')
         UNION ALL SELECT h.id, h.status, p.at, NULL, p.equity FROM hunts h LEFT JOIN hunt_points p ON p.hunt_id = h.id AND p.at = (SELECT MAX(at) FROM hunt_points WHERE hunt_id = h.id) WHERE h.user_id = ?1 AND (?2 IS NULL OR h.id = ?2) AND h.status IN ('active', 'stopping')
         UNION ALL SELECT id, status, json_extract(state_json, '$.at'), NULL, json_extract(state_json, '$.equity') FROM copies WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2) AND status IN ('active', 'stopping')`,
      )
      .bind(userId, run)
      .all();
    return { steps: parseRows("strategy_log", RunRow, steps.results), cuts: parseRows("strategy_log_trimmed", Cut, cuts.results), marks: parseRows("deployments", Mark, marks.results) };
  }
  /** Steps agents wrote to this run since `since`. */
  async written(runId: string, since: number): Promise<number> {
    const r = z.object({ n: z.number().int() }).parse(await this.db.prepare("SELECT COUNT(*) AS n FROM strategy_log WHERE run_id = ? AND at >= ? AND written_by <> ?").bind(runId, since, COGNIS).first());
    return r.n;
  }
}
