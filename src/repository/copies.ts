import { z } from "zod";
import type { SqlDb, SqlStatement } from "../dao/db.js";
import { parseOptionalRow, parseRows } from "../dao/rows.js";
import { StrategyLogDao } from "../dao/strategy-log.js";
import { COGNIS, type LogStep } from "../model/steps.js";

// Copies in D1. A step is one batch guarded by the revision it was decided on: the state and its log
// both apply, or neither does.

const Row = z
  .object({ id: z.string(), user_id: z.string(), name: z.string(), rules_json: z.string(), status: z.enum(["active", "stopping", "stopped"]), reason: z.string().nullable(), state_json: z.string(), rev: z.number().int(), created_at: z.number().int(), ended_at: z.number().int().nullable() })
  .transform((r) => ({ id: r.id, userId: r.user_id, name: r.name, rulesJson: r.rules_json, status: r.status, reason: r.reason, stateJson: r.state_json, rev: r.rev, createdAt: r.created_at, endedAt: r.ended_at }));
export type CopyRow = z.output<typeof Row>;
const COLUMNS = "id, user_id, name, rules_json, status, reason, state_json, rev, created_at, ended_at";

export class CopyRepository {
  private readonly log: StrategyLogDao;
  constructor(private readonly db: SqlDb) {
    this.log = new StrategyLogDao(db);
  }

  /** False when the user already has `max` running. One statement, so two starts cannot both pass. */
  async start(c: Pick<CopyRow, "id" | "userId" | "name" | "rulesJson" | "stateJson" | "createdAt">, max: number): Promise<boolean> {
    const r = await this.db
      .prepare("INSERT INTO copies (id, user_id, name, rules_json, status, state_json, next_at, created_at) SELECT ?, ?, ?, ?, 'active', ?, ?, ? WHERE (SELECT COUNT(*) FROM copies WHERE user_id = ? AND status <> 'stopped') < ?")
      .bind(c.id, c.userId, c.name, c.rulesJson, c.stateJson, c.createdAt, c.createdAt, c.userId, max)
      .run();
    return r.meta.changes === 1;
  }
  get = async (userId: string, id: string): Promise<CopyRow | null> => parseOptionalRow("copies", Row, await this.db.prepare(`SELECT ${COLUMNS} FROM copies WHERE id = ? AND user_id = ?`).bind(id, userId).first());
  list = async (userId: string): Promise<CopyRow[]> => parseRows("copies", Row, (await this.db.prepare(`SELECT ${COLUMNS} FROM copies WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 50`).bind(userId).all()).results);
  due = async (now: number, limit: number): Promise<CopyRow[]> => parseRows("copies", Row, (await this.db.prepare(`SELECT ${COLUMNS} FROM copies WHERE status <> 'stopped' AND next_at <= ? ORDER BY next_at LIMIT ?`).bind(now, limit).all()).results);
  running = async (): Promise<boolean> => (await this.db.prepare("SELECT 1 AS x FROM copies WHERE status <> 'stopped' LIMIT 1").first()) !== null;
  /** The revision moves too, so a step decided before the stop cannot be written after it. */
  async requestStop(userId: string, id: string, now: number): Promise<void> {
    await this.db.prepare("UPDATE copies SET status = 'stopping', next_at = ?, rev = rev + 1 WHERE id = ? AND user_id = ? AND status = 'active'").bind(now, id, userId).run();
  }
  /** False when someone else wrote first; nothing of this step is then kept. */
  async write(c: Pick<CopyRow, "id" | "rev">, w: { readonly stateJson: string; readonly at: number; readonly nextAt: number; readonly log: readonly LogStep[]; readonly end: string | null }): Promise<boolean> {
    const batch: SqlStatement[] = [];
    if (w.log.length > 0) batch.push(this.log.insert(c.id, w.at, COGNIS, w.log, { sql: "EXISTS (SELECT 1 FROM copies WHERE id = ? AND rev = ? AND status <> 'stopped')", values: [c.id, c.rev] }), this.log.prune(c.id));
    batch.push(
      w.end === null
        ? this.db.prepare("UPDATE copies SET state_json = ?, next_at = ?, rev = rev + 1 WHERE id = ? AND rev = ? AND status <> 'stopped'").bind(w.stateJson, w.nextAt, c.id, c.rev)
        : this.db.prepare("UPDATE copies SET state_json = ?, next_at = ?, rev = rev + 1, status = 'stopped', reason = ?, ended_at = ? WHERE id = ? AND rev = ? AND status <> 'stopped'").bind(w.stateJson, w.nextAt, w.end, w.at, c.id, c.rev),
    );
    return (await this.db.batch(batch)).at(-1)?.meta.changes === 1;
  }
}
