import { z } from "zod";
import { COGNIS, MAX_KEPT, STEP_KINDS, type KeptStep, type LogStep } from "../model/steps.js";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

// Strategy logs in D1. Steps go in as one statement, guarded by whatever guards the write they
// belong to, so they are kept with it or not at all (MN-LG-3).

const text = <T>(schema: z.ZodType<T>) => z.string().transform((s): T => schema.parse(JSON.parse(s)));
const Row = z
  .object({ id: z.number().int(), at: z.number().int(), kind: z.enum(STEP_KINDS), name: z.string(), text: z.string(), symbol: z.string().nullable(), bar: z.number().int().nullable(), thread: z.string().nullable(), signals: text(z.array(z.string())), vals: text(z.record(z.string(), z.number())), written_by: z.string() })
  .transform(({ vals, written_by, ...r }): KeptStep => ({ ...r, values: vals, by: written_by }));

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
  /** Steps agents wrote to this run since `since`. */
  async written(runId: string, since: number): Promise<number> {
    const r = z.object({ n: z.number().int() }).parse(await this.db.prepare("SELECT COUNT(*) AS n FROM strategy_log WHERE run_id = ? AND at >= ? AND written_by <> ?").bind(runId, since, COGNIS).first());
    return r.n;
  }
}
