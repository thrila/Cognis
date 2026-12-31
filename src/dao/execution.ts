import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

// Connections, deployments and what deployments did. Every write a worker makes is fenced: it
// applies only while the deployment's lease token is still the one that worker claimed with.

const RUNNING = "('active', 'stopping')";
export const FENCE = "EXISTS (SELECT 1 FROM deployments WHERE id = ? AND lease_token = ?)";

export const DEPLOYMENT_STATUSES = ["active", "stopping", "stopped", "passed", "breached"] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];
export const MODES = ["paper", "sandbox", "live"] as const;
export type Mode = (typeof MODES)[number];

const Connection = z
  .object({ id: z.string(), user_id: z.string(), label: z.string(), mode: z.enum(["sandbox", "live"]), tier: z.string(), venue_account: z.string(), personal: z.number().int(), sealed_key: z.string(), hint: z.string(), created_at: z.number().int() })
  .transform((r) => ({ id: r.id, userId: r.user_id, label: r.label, mode: r.mode, tier: r.tier, venueAccount: r.venue_account, personal: r.personal === 1, sealedKey: r.sealed_key, hint: r.hint, createdAt: r.created_at }));
export type ConnectionRow = z.output<typeof Connection>;

const Deployment = z
  .object({
    id: z.string(),
    user_id: z.string(),
    playbook_id: z.string(),
    playbook_version: z.number().int(),
    mode: z.enum(MODES),
    connection_id: z.string().nullable(),
    venue_account: z.string().nullable(),
    program_json: z.string(),
    policy_json: z.string(),
    status: z.enum(DEPLOYMENT_STATUSES),
    status_reason: z.string().nullable(),
    state_json: z.string(),
    risk_bps: z.number().int().nullable(),
    created_at: z.number().int(),
    ended_at: z.number().int().nullable(),
  })
  .transform((r) => ({
    id: r.id,
    userId: r.user_id,
    playbookId: r.playbook_id,
    playbookVersion: r.playbook_version,
    mode: r.mode,
    connectionId: r.connection_id,
    venueAccount: r.venue_account,
    programJson: r.program_json,
    policyJson: r.policy_json,
    status: r.status,
    statusReason: r.status_reason,
    stateJson: r.state_json,
    riskBps: r.risk_bps,
    createdAt: r.created_at,
    endedAt: r.ended_at,
  }));
export type DeploymentRow = z.output<typeof Deployment>;
export type NewDeployment = Omit<DeploymentRow, "status" | "statusReason" | "endedAt" | "riskBps">;

const Order = z
  .object({
    id: z.string(),
    deployment_id: z.string(),
    kind: z.enum(["open", "close"]),
    side: z.enum(["long", "short"]),
    size: z.string(),
    stop: z.string().nullable(),
    take: z.string().nullable(),
    reason: z.string(),
    balance_before: z.string(),
    bar: z.number().int(),
    status: z.enum(["sending", "filled", "rejected", "lost"]),
    price: z.string().nullable(),
    pnl: z.string().nullable(),
    note: z.string().nullable(),
    created_at: z.number().int(),
    settled_at: z.number().int().nullable(),
  })
  .transform((r) => ({
    id: r.id,
    deploymentId: r.deployment_id,
    kind: r.kind,
    side: r.side,
    size: r.size,
    stop: r.stop,
    take: r.take,
    reason: r.reason,
    balanceBefore: r.balance_before,
    bar: r.bar,
    status: r.status,
    price: r.price,
    pnl: r.pnl,
    note: r.note,
    createdAt: r.created_at,
    settledAt: r.settled_at,
  }));
export type OrderRow = z.output<typeof Order>;

export const EVENT_KINDS = ["started", "opened", "closed", "paused", "halted", "rejected", "unreachable", "recovered"] as const;
const Event = z.object({ at: z.number().int(), kind: z.enum(EVENT_KINDS), text: z.string() });
export type EventRow = z.output<typeof Event>;
const Point = z.object({ at: z.number().int(), equity: z.string(), start_of_day: z.string() }).transform((r) => ({ at: r.at, equity: r.equity, startOfDay: r.start_of_day }));
export type PointRow = z.output<typeof Point>;

export class ExecutionDao {
  constructor(private readonly db: SqlDb) {}

  insertConnection(r: ConnectionRow, max: number): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO venue_connections (id, user_id, label, mode, tier, venue_account, personal, sealed_key, hint, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM venue_connections WHERE user_id = ? AND removed_at IS NULL) < ?`,
      )
      .bind(r.id, r.userId, r.label, r.mode, r.tier, r.venueAccount, r.personal ? 1 : 0, r.sealedKey, r.hint, r.createdAt, r.userId, max);
  }

  async connections(userId: string): Promise<ConnectionRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM venue_connections WHERE user_id = ? AND removed_at IS NULL ORDER BY created_at, id").bind(userId).all();
    return parseRows("venue_connections", Connection, results);
  }

  async connection(userId: string, id: string): Promise<ConnectionRow | null> {
    return parseOptionalRow("venue_connections", Connection, await this.db.prepare("SELECT * FROM venue_connections WHERE user_id = ? AND id = ? AND removed_at IS NULL").bind(userId, id).first());
  }

  /** Forgets the key, unless a running deployment still trades with it. */
  removeConnection(userId: string, id: string, now: number): SqlStatement {
    return this.db
      .prepare(`UPDATE venue_connections SET sealed_key = '', removed_at = ? WHERE user_id = ? AND id = ? AND removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM deployments WHERE connection_id = ? AND status IN ${RUNNING})`)
      .bind(now, userId, id, id);
  }

  /** One statement decides the user's cap and MN-EX-8; the unique index backs the second. */
  insertDeployment(r: NewDeployment, maxRunning: number): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO deployments (id, user_id, playbook_id, playbook_version, mode, connection_id, venue_account, program_json, policy_json, status, state_json, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?
         WHERE (SELECT COUNT(*) FROM deployments WHERE user_id = ? AND status IN ${RUNNING}) < ?
           AND NOT EXISTS (SELECT 1 FROM deployments WHERE venue_account = ? AND status IN ${RUNNING})
           AND (? IS NULL OR EXISTS (SELECT 1 FROM venue_connections WHERE id = ? AND removed_at IS NULL))`,
      )
      .bind(r.id, r.userId, r.playbookId, r.playbookVersion, r.mode, r.connectionId, r.venueAccount, r.programJson, r.policyJson, r.stateJson, r.createdAt, r.userId, maxRunning, r.venueAccount, r.connectionId, r.connectionId);
  }

  async deployment(userId: string, id: string): Promise<DeploymentRow | null> {
    return parseOptionalRow("deployments", Deployment, await this.db.prepare("SELECT * FROM deployments WHERE user_id = ? AND id = ?").bind(userId, id).first());
  }

  async deployments(userId: string, limit: number): Promise<DeploymentRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM deployments WHERE user_id = ? ORDER BY created_at DESC, id LIMIT ?").bind(userId, limit).all();
    return parseRows("deployments", Deployment, results);
  }

  /**
   * Paper runs of one version under one set of guardrails, with how long each is known to
   * have run: the time between its equity points, where a gap over 15 minutes counts as 15. */
  async paperRuns(userId: string, playbookId: string, version: number, policyJson: string, since: number): Promise<{ row: DeploymentRow; ranMs: number }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT d.*, COALESCE((SELECT SUM(MIN(gap, 900000)) FROM (SELECT at - LAG(at, 1, d.created_at) OVER (ORDER BY at) AS gap FROM execution_points WHERE deployment_id = d.id)), 0) AS ran_ms FROM deployments d
         WHERE d.user_id = ? AND d.playbook_id = ? AND d.playbook_version = ? AND d.mode = 'paper' AND d.policy_json = ? AND d.created_at >= ? ORDER BY d.created_at DESC, d.id LIMIT 20`,
      )
      .bind(userId, playbookId, version, policyJson, since)
      .all();
    const ran = parseRows("deployments", z.object({ ran_ms: z.number().int() }), results);
    return parseRows("deployments", Deployment, results).map((row, i) => ({ row, ranMs: ran[i]?.ran_ms ?? 0 }));
  }

  async busyAccount(venueAccount: string): Promise<boolean> {
    return (await this.db.prepare(`SELECT 1 AS x FROM deployments WHERE venue_account = ? AND status IN ${RUNNING}`).bind(venueAccount).first()) !== null;
  }

  requestStop(userId: string, id: string): SqlStatement {
    return this.db.prepare("UPDATE deployments SET status = 'stopping', lease_until = CASE WHEN lease_token IS NULL THEN 0 ELSE lease_until END WHERE user_id = ? AND id = ? AND status = 'active'").bind(userId, id);
  }

  /** Swaps one set of guardrails for another, only if nobody changed them since (MN-GR-1). */
  replacePolicy(userId: string, id: string, was: string, next: string): SqlStatement {
    return this.db.prepare("UPDATE deployments SET policy_json = ? WHERE user_id = ? AND id = ? AND status = 'active' AND policy_json = ?").bind(next, userId, id, was);
  }
  policyEvent(userId: string, id: string, was: string, e: EventRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO execution_events (deployment_id, at, kind, text) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM deployments WHERE user_id = ? AND id = ? AND status = 'active' AND policy_json = ?)")
      .bind(id, e.at, e.kind, e.text, userId, id, was);
  }

  /** The new size and the note of it, only while the size is still `was`. */
  resize(userId: string, id: string, was: number | null, next: number, e: EventRow): SqlStatement[] {
    const where = "user_id = ? AND id = ? AND status = 'active' AND risk_bps IS ?";
    return [
      this.db.prepare(`INSERT INTO execution_events (deployment_id, at, kind, text) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM deployments WHERE ${where})`).bind(id, e.at, e.kind, e.text, userId, id, was),
      this.db.prepare(`UPDATE deployments SET risk_bps = ? WHERE ${where}`).bind(next, userId, id, was),
    ];
  }

  async due(now: number, limit: number): Promise<string[]> {
    const { results } = await this.db.prepare(`SELECT id FROM deployments WHERE status IN ${RUNNING} AND lease_until <= ? ORDER BY lease_until LIMIT ?`).bind(now, limit).all();
    return parseRows("deployments", z.object({ id: z.string() }), results).map((r) => r.id);
  }

  async anyRunning(): Promise<boolean> {
    return (await this.db.prepare(`SELECT 1 AS x FROM deployments WHERE status IN ${RUNNING} LIMIT 1`).first()) !== null;
  }

  async claim(id: string, token: string, now: number, until: number): Promise<DeploymentRow | null> {
    const row = await this.db.prepare(`UPDATE deployments SET lease_token = ?, lease_until = ? WHERE id = ? AND status IN ${RUNNING} AND lease_until <= ? RETURNING *`).bind(token, until, id, now).first();
    return parseOptionalRow("deployments", Deployment, row);
  }

  /** An opening order is written only while the deployment is still active. */
  insertOrder(o: OrderRow, token: string): SqlStatement {
    const allowed = o.kind === "open" ? "('active')" : RUNNING;
    return this.db
      .prepare(
        `INSERT INTO execution_orders (id, deployment_id, kind, side, size, stop, take, reason, balance_before, bar, status, price, pnl, note, created_at, settled_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM deployments WHERE id = ? AND lease_token = ? AND status IN ${allowed})`,
      )
      .bind(o.id, o.deploymentId, o.kind, o.side, o.size, o.stop, o.take, o.reason, o.balanceBefore, o.bar, o.status, o.price, o.pnl, o.note, o.createdAt, o.settledAt, o.deploymentId, token);
  }

  settleOrder(id: string, deploymentId: string, token: string, r: { status: "filled" | "rejected" | "lost"; price: string | null; pnl: string | null; note: string | null; at: number }): SqlStatement {
    return this.db
      .prepare(`UPDATE execution_orders SET status = ?, price = ?, pnl = ?, note = ?, settled_at = ? WHERE id = ? AND status = 'sending' AND ${FENCE}`)
      .bind(r.status, r.price, r.pnl, r.note, r.at, id, deploymentId, token);
  }

  async inFlight(deploymentId: string): Promise<OrderRow | null> {
    return parseOptionalRow("execution_orders", Order, await this.db.prepare("SELECT * FROM execution_orders WHERE deployment_id = ? AND status = 'sending'").bind(deploymentId).first());
  }

  async orders(deploymentId: string, limit: number): Promise<OrderRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM execution_orders WHERE deployment_id = ? ORDER BY created_at DESC, id LIMIT ?").bind(deploymentId, limit).all();
    return parseRows("execution_orders", Order, results);
  }

  insertEvent(deploymentId: string, e: EventRow, token: string | null): SqlStatement {
    return token === null
      ? this.db.prepare("INSERT INTO execution_events (deployment_id, at, kind, text) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM deployments WHERE id = ?)").bind(deploymentId, e.at, e.kind, e.text, deploymentId)
      : this.db.prepare(`INSERT INTO execution_events (deployment_id, at, kind, text) SELECT ?, ?, ?, ? WHERE ${FENCE}`).bind(deploymentId, e.at, e.kind, e.text, deploymentId, token);
  }

  async events(deploymentId: string, limit: number): Promise<EventRow[]> {
    const { results } = await this.db.prepare("SELECT at, kind, text FROM execution_events WHERE deployment_id = ? ORDER BY id DESC LIMIT ?").bind(deploymentId, limit).all();
    return parseRows("execution_events", Event, results);
  }

  insertPoint(deploymentId: string, p: PointRow, token: string): SqlStatement {
    return this.db.prepare(`INSERT OR REPLACE INTO execution_points (deployment_id, at, equity, start_of_day) SELECT ?, ?, ?, ? WHERE ${FENCE}`).bind(deploymentId, p.at, p.equity, p.startOfDay, deploymentId, token);
  }

  async points(deploymentId: string, limit: number): Promise<PointRow[]> {
    const { results } = await this.db.prepare("SELECT at, equity, start_of_day FROM execution_points WHERE deployment_id = ? ORDER BY at DESC LIMIT ?").bind(deploymentId, limit).all();
    return parseRows("execution_points", Point, results).reverse();
  }

  /** `opening`: the state belongs to an opening order, so it applies only where that order does. */
  saveState(id: string, token: string, stateJson: string, opening: boolean): SqlStatement {
    return this.db.prepare(`UPDATE deployments SET state_json = ? WHERE id = ? AND lease_token = ?${opening ? " AND status = 'active'" : ""}`).bind(stateJson, id, token);
  }

  /**
   * Hands the deployment back; the next worker may claim it from `nextAt`, or at once when a
   * stop arrived during a step that was claimed as active.
   */
  release(id: string, token: string, nextAt: number, wasActive: boolean): SqlStatement {
    return this.db.prepare(`UPDATE deployments SET lease_token = NULL, lease_until = ${wasActive ? "CASE WHEN status = 'stopping' THEN 0 ELSE ? END" : "?"} WHERE id = ? AND lease_token = ?`).bind(nextAt, id, token);
  }

  end(id: string, token: string, status: "stopped" | "passed" | "breached", reason: string, at: number): SqlStatement {
    return this.db.prepare(`UPDATE deployments SET status = ?, status_reason = ?, ended_at = ? WHERE id = ? AND lease_token = ? AND status IN ${RUNNING}`).bind(status, reason, at, id, token);
  }

  saveSignup(userId: string, refCode: string, at: number): SqlStatement {
    return this.db.prepare("INSERT INTO program_signups (user_id, venue, ref_code, stated_at) VALUES (?, 'garuda', ?, ?) ON CONFLICT DO UPDATE SET ref_code = excluded.ref_code, stated_at = excluded.stated_at").bind(userId, refCode, at);
  }

  async signup(userId: string): Promise<{ ref_code: string; stated_at: number } | null> {
    return parseOptionalRow("program_signups", z.object({ ref_code: z.string(), stated_at: z.number().int() }), await this.db.prepare("SELECT ref_code, stated_at FROM program_signups WHERE user_id = ? AND venue = 'garuda'").bind(userId).first());
  }
}
