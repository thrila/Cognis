import { z } from "zod";
import type { SqlDb, SqlStatement } from "../dao/db.js";
import type { Closed } from "../core/hunt.js";
import { COGNIS, type LogStep } from "../model/steps.js";
import { StrategyLogDao } from "../dao/strategy-log.js";

// Hunts in D1. Every change is one batch guarded by the revision it was decided on: the state,
// the trade it closed and the point on the curve all apply, or none do (MN-PF-5).

const Row = z
  .object({ id: z.string(), user_id: z.string(), name: z.string(), spec_json: z.string(), mode: z.enum(["paper", "live"]), wallet: z.string().nullable(), trial_id: z.string().nullable(), status: z.enum(["active", "stopping", "stopped"]), reason: z.string().nullable(), state_json: z.string(), rev: z.number(), next_at: z.number(), created_at: z.number(), ended_at: z.number().nullable() })
  .transform((r) => ({ id: r.id, userId: r.user_id, name: r.name, specJson: r.spec_json, mode: r.mode, wallet: r.wallet, trialId: r.trial_id, status: r.status, reason: r.reason, stateJson: r.state_json, rev: r.rev, nextAt: r.next_at, createdAt: r.created_at, endedAt: r.ended_at }));
export type HuntRow = z.output<typeof Row>;
const Trade = z.object({ mint: z.string(), symbol: z.string(), cost: z.string(), proceeds: z.string(), opened_at: z.number(), closed_at: z.number(), exit: z.string() });
const Point = z.object({ at: z.number(), equity: z.string() });

export type NewHunt = Pick<HuntRow, "id" | "userId" | "name" | "specJson" | "mode" | "wallet" | "trialId" | "stateJson" | "createdAt">;
export interface HuntWrite {
  stateJson: string;
  nextAt: number;
  closed?: Closed | null;
  point?: { at: number; equity: bigint } | null;
  end?: string;
  log?: { readonly at: number; readonly steps: readonly LogStep[] };
  signature?: { signature: string; askId: string };
}

export class HuntRepository {
  private readonly log: StrategyLogDao;
  constructor(private readonly db: SqlDb) {
    this.log = new StrategyLogDao(db);
  }

  /** False when the user already has `max` running. One statement, so two starts cannot both pass. */
  async start(h: NewHunt, max: number): Promise<boolean> {
    const r = await this.db
      .prepare("INSERT INTO hunts (id, user_id, name, spec_json, mode, wallet, trial_id, status, state_json, next_at, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ? WHERE (SELECT COUNT(*) FROM hunts WHERE user_id = ? AND status <> 'stopped') < ?")
      .bind(h.id, h.userId, h.name, h.specJson, h.mode, h.wallet, h.trialId, h.stateJson, h.createdAt, h.createdAt, h.userId, max)
      .run();
    return r.meta.changes === 1;
  }
  async get(userId: string, id: string): Promise<HuntRow | null> {
    const r = await this.db.prepare("SELECT * FROM hunts WHERE id = ? AND user_id = ?").bind(id, userId).first();
    return r === null ? null : Row.parse(r);
  }
  async list(userId: string): Promise<HuntRow[]> {
    return z.array(Row).parse((await this.db.prepare("SELECT * FROM hunts WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 50").bind(userId).all()).results);
  }
  async due(now: number, limit: number): Promise<HuntRow[]> {
    return z.array(Row).parse((await this.db.prepare("SELECT * FROM hunts WHERE status <> 'stopped' AND next_at <= ? ORDER BY next_at LIMIT ?").bind(now, limit).all()).results);
  }
  async running(): Promise<boolean> {
    return (await this.db.prepare("SELECT 1 AS x FROM hunts WHERE status <> 'stopped' LIMIT 1").first()) !== null;
  }
  async requestStop(userId: string, id: string, now: number): Promise<void> {
    // The revision moves too, so a step decided before the stop cannot be written after it.
    await this.db.prepare("UPDATE hunts SET status = 'stopping', next_at = ?, rev = rev + 1 WHERE id = ? AND user_id = ? AND status = 'active'").bind(now, id, userId).run();
  }
  /** False when someone else wrote first; nothing of this step is then kept. */
  async write(h: Pick<HuntRow, "id" | "rev">, w: HuntWrite): Promise<boolean> {
    const at = h.rev + 1;
    const mine = "EXISTS (SELECT 1 FROM hunts WHERE id = ? AND rev = ?)";
    const batch: SqlStatement[] = [];
    // Written before the row moves on, each only if the row is still at our revision.
    if (w.signature !== undefined) batch.push(this.db.prepare(`INSERT INTO hunt_signatures (signature, hunt_id, ask_id) SELECT ?, ?, ? WHERE ${mine}`).bind(w.signature.signature, h.id, w.signature.askId, h.id, h.rev));
    const c = w.closed ?? null;
    if (c !== null) batch.push(this.db.prepare(`INSERT INTO hunt_trades (hunt_id, rev, mint, symbol, cost, proceeds, opened_at, closed_at, exit) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${mine}`).bind(h.id, at, c.mint, c.symbol, c.cost.toString(), c.proceeds.toString(), c.openedAt, c.closedAt, c.exit, h.id, h.rev));
    const p = w.point ?? null;
    if (p !== null) batch.push(this.db.prepare(`INSERT OR IGNORE INTO hunt_points (hunt_id, at, equity) SELECT ?, ?, ? WHERE ${mine}`).bind(h.id, p.at, p.equity.toString(), h.id, h.rev));
    if (w.log !== undefined && w.log.steps.length > 0) batch.push(this.log.insert(h.id, w.log.at, COGNIS, w.log.steps, { sql: mine, values: [h.id, h.rev] }), this.log.prune(h.id));
    batch.push(
      w.end === undefined
        ? this.db.prepare("UPDATE hunts SET state_json = ?, next_at = ?, rev = ? WHERE id = ? AND rev = ? AND status <> 'stopped'").bind(w.stateJson, w.nextAt, at, h.id, h.rev)
        : this.db.prepare("UPDATE hunts SET state_json = ?, next_at = ?, rev = ?, status = 'stopped', reason = ?, ended_at = ? WHERE id = ? AND rev = ? AND status <> 'stopped'").bind(w.stateJson, w.nextAt, at, w.end, w.nextAt, h.id, h.rev),
    );
    return (await this.db.batch(batch)).at(-1)?.meta.changes === 1;
  }
  async signatureUsed(signature: string): Promise<boolean> {
    return (await this.db.prepare("SELECT 1 AS x FROM hunt_signatures WHERE signature = ?").bind(signature).first()) !== null;
  }
  async trades(id: string, limit: number) {
    return z.array(Trade).parse((await this.db.prepare("SELECT mint, symbol, cost, proceeds, opened_at, closed_at, exit FROM hunt_trades WHERE hunt_id = ? ORDER BY rev DESC LIMIT ?").bind(id, limit).all()).results);
  }
  async points(id: string, limit: number) {
    return z.array(Point).parse((await this.db.prepare("SELECT at, equity FROM hunt_points WHERE hunt_id = ? ORDER BY at DESC LIMIT ?").bind(id, limit).all()).results).reverse();
  }
}
