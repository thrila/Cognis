import type { SqlDb, SqlStatement } from "../dao/db.js";
import { ExecutionDao, FENCE, type ConnectionRow, type DeploymentRow, type EventRow, type NewDeployment, type OrderRow, type PointRow } from "../dao/execution.js";
import { COGNIS, type LogStep } from "../model/steps.js";
import { StrategyLogDao } from "../dao/strategy-log.js";
import { newPlaybookDao, type PlaybookDao } from "../dao/playbooks.js";

export type { ConnectionRow, DeploymentRow, DeploymentStatus, EventRow, Mode, NewDeployment, OrderRow, PointRow } from "../dao/execution.js";
export type { NewTest, PlaybookRow, ProofRow, Stage, TestHeadRow } from "../dao/playbooks.js";

// Venue execution's units of work. A worker's step is one D1 batch: the order, the events, the
// state and the release all apply, or none do (MN-EX-3).

/** The most one step of a worker writes to the log. */
const MAX_STEP_LOG = 60;

export interface OrderEnd {
  id: string;
  status: "filled" | "rejected" | "lost";
  price: string | null;
  pnl: string | null;
  note: string | null;
}

export interface StepWrite {
  stateJson: string;
  /** A new order row: 'sending' before a venue order is sent, or 'filled' at once on paper. */
  order?: OrderRow;
  settle?: OrderEnd;
  events?: readonly EventRow[];
  /** Steps for the strategy's log (MN-LG-3). */
  log?: readonly LogStep[];
  point?: PointRow | null;
  end?: { status: "stopped" | "passed" | "breached"; reason: string };
  /** Give the lease back, to be claimable from this time. */
  release?: number;
  /** The deployment was active when this step claimed it. */
  wasActive: boolean;
}

export class ExecutionRepository {
  private readonly dao: ExecutionDao;
  private readonly log: StrategyLogDao;
  readonly playbooks: PlaybookDao;

  constructor(private readonly db: SqlDb) {
    this.dao = new ExecutionDao(db);
    this.log = new StrategyLogDao(db);
    this.playbooks = newPlaybookDao(db);
  }

  addConnection = async (r: ConnectionRow, max: number): Promise<boolean> => (await this.dao.insertConnection(r, max).run()).meta.changes === 1;
  connections = (userId: string) => this.dao.connections(userId);
  connection = (userId: string, id: string) => this.dao.connection(userId, id);
  removeConnection = async (userId: string, id: string, now: number): Promise<boolean> => (await this.dao.removeConnection(userId, id, now).run()).meta.changes === 1;

  /** "busy": the venue account already has a running deployment (MN-EX-8). */
  async start(r: NewDeployment, maxRunning: number, event: EventRow): Promise<"started" | "busy" | "limit"> {
    const [inserted] = await this.db.batch([
      this.dao.insertDeployment(r, maxRunning),
      this.dao.insertEvent(r.id, event, null),
      // The first live run and its version's stage are written together (MN-LP-1).
      ...(r.mode === "live" ? [this.db.prepare("UPDATE playbooks SET stage = 'live' WHERE id = ? AND version = ? AND stage = 'paper' AND EXISTS (SELECT 1 FROM deployments WHERE id = ?)").bind(r.playbookId, r.playbookVersion, r.id)] : []),
    ]);
    if (inserted?.meta.changes === 1) return "started";
    return r.venueAccount !== null && (await this.dao.busyAccount(r.venueAccount)) ? "busy" : "limit";
  }

  deployment = (userId: string, id: string) => this.dao.deployment(userId, id);
  paperRuns = (userId: string, playbookId: string, version: number, policyJson: string, since: number) => this.dao.paperRuns(userId, playbookId, version, policyJson, since);
  deployments = (userId: string, limit: number) => this.dao.deployments(userId, limit);
  requestStop = async (userId: string, id: string): Promise<boolean> => (await this.dao.requestStop(userId, id).run()).meta.changes === 1;
  /** The new guardrails and the note of them, together. False when they changed under us. */
  replacePolicy = async (userId: string, id: string, was: string, next: string, event: EventRow): Promise<boolean> => (await this.db.batch([this.dao.policyEvent(userId, id, was, event), this.dao.replacePolicy(userId, id, was, next)])).at(-1)?.meta.changes === 1;
  /** False when the size changed under us, or it is no longer running. */
  resize = async (userId: string, id: string, was: number | null, next: number, event: EventRow): Promise<boolean> => (await this.db.batch(this.dao.resize(userId, id, was, next, event))).at(-1)?.meta.changes === 1;
  due = (now: number, limit: number) => this.dao.due(now, limit);
  anyRunning = () => this.dao.anyRunning();
  claim = (id: string, token: string, now: number, until: number): Promise<DeploymentRow | null> => this.dao.claim(id, token, now, until);
  inFlight = (id: string) => this.dao.inFlight(id);
  orders = (id: string, limit: number) => this.dao.orders(id, limit);
  events = (id: string, limit: number) => this.dao.events(id, limit);
  points = (id: string, limit: number) => this.dao.points(id, limit);
  signup = (userId: string) => this.dao.signup(userId);
  saveSignup = async (userId: string, refCode: string, at: number): Promise<void> => {
    await this.dao.saveSignup(userId, refCode, at).run();
  };

  /**
   * One worker step. False when the lease is no longer this worker's, or when an opening order
   * was refused because the deployment is stopping: the caller must then send nothing.
   */
  async write(id: string, token: string, now: number, w: StepWrite): Promise<boolean> {
    const batch: SqlStatement[] = [this.dao.saveState(id, token, w.stateJson, w.order?.kind === "open")];
    if (w.order !== undefined) batch.push(this.dao.insertOrder(w.order, token));
    if (w.settle !== undefined) batch.push(this.dao.settleOrder(w.settle.id, id, token, { ...w.settle, at: now }));
    for (const e of w.events ?? []) batch.push(this.dao.insertEvent(id, e, token));
    if (w.log !== undefined && w.log.length > 0) batch.push(this.log.insert(id, now, COGNIS, w.log.slice(0, MAX_STEP_LOG), { sql: FENCE, values: [id, token] }), this.log.prune(id));
    if (w.point !== undefined && w.point !== null) batch.push(this.dao.insertPoint(id, w.point, token));
    if (w.end !== undefined) batch.push(this.dao.end(id, token, w.end.status, w.end.reason, now));
    // Last: the statements above are fenced by the token this one gives up.
    if (w.release !== undefined) batch.push(this.dao.release(id, token, w.release, w.wasActive));
    const done = await this.db.batch(batch);
    return done[0]?.meta.changes === 1 && (w.order === undefined || done[1]?.meta.changes === 1);
  }
}
