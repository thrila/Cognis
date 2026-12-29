// Portfolio totals (SPEC.md "Profiles and portfolio"). Pure bigint arithmetic over what each
// run last recorded: no conversion between USD and SOL, and no money total across modes.

export const DEPLOYMENT_MODES = ["paper", "sandbox", "live"] as const;
export type DeploymentMode = (typeof DEPLOYMENT_MODES)[number];
export const HUNT_MODES = ["paper", "live"] as const;
export type HuntMode = (typeof HUNT_MODES)[number];

export const DEPLOYMENT_STATUSES = ["active", "stopping", "stopped", "passed", "breached"] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];
export const HUNT_STATUSES = ["active", "stopping", "stopped"] as const;
export type HuntStatus = (typeof HUNT_STATUSES)[number];

/** A deployment's or hunt's recorded money, in its own unit (micro-USDC or lamports). */
export interface Figure<M extends string> {
  readonly mode: M;
  readonly status: string;
  readonly starting: bigint;
  readonly equity: bigint;
}

export interface DeploymentFigure extends Figure<DeploymentMode> {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  /** The market its strategy names, which says nothing of what it holds now. */
  readonly market: string;
  /** False when it runs a strategy someone else let this person use. */
  readonly own: boolean;
  readonly symbol: string;
  readonly status: DeploymentStatus;
}

export interface HuntFigure extends Figure<HuntMode> {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly status: HuntStatus;
}

export interface Bucket {
  readonly count: number;
  readonly running: number;
  readonly starting: bigint;
  readonly equity: bigint;
  readonly pnl: bigint;
}

export const EMPTY_BUCKET: Bucket = { count: 0, running: 0, starting: 0n, equity: 0n, pnl: 0n };

/** Active or stopping is running: the run still holds or is closing a position. */
export const isRunning = (status: string): boolean => status === "active" || status === "stopping";

export function addFigure(b: Bucket, f: Figure<string>): Bucket {
  return {
    count: b.count + 1,
    running: b.running + (isRunning(f.status) ? 1 : 0),
    starting: b.starting + f.starting,
    equity: b.equity + f.equity,
    pnl: b.pnl + (f.equity - f.starting),
  };
}

export type DeploymentTotals = Readonly<Record<DeploymentMode, Bucket>>;
export type HuntTotals = Readonly<Record<HuntMode, Bucket>>;

export function sumDeployments(entries: readonly Figure<DeploymentMode>[]): DeploymentTotals {
  let paper = EMPTY_BUCKET;
  let sandbox = EMPTY_BUCKET;
  let live = EMPTY_BUCKET;
  for (const e of entries) {
    switch (e.mode) {
      case "paper":
        paper = addFigure(paper, e);
        break;
      case "sandbox":
        sandbox = addFigure(sandbox, e);
        break;
      case "live":
        live = addFigure(live, e);
        break;
    }
  }
  return { paper, sandbox, live };
}

export function sumHunts(entries: readonly Figure<HuntMode>[]): HuntTotals {
  let paper = EMPTY_BUCKET;
  let live = EMPTY_BUCKET;
  for (const e of entries) {
    switch (e.mode) {
      case "paper":
        paper = addFigure(paper, e);
        break;
      case "live":
        live = addFigure(live, e);
        break;
    }
  }
  return { paper, live };
}

export interface DeploymentStatusCounts {
  active: number;
  stopping: number;
  stopped: number;
  passed: number;
  breached: number;
}

export interface HuntStatusCounts {
  active: number;
  stopping: number;
  stopped: number;
}

export const EMPTY_DEPLOYMENT_STATUS_COUNTS: DeploymentStatusCounts = { active: 0, stopping: 0, stopped: 0, passed: 0, breached: 0 };
export const EMPTY_HUNT_STATUS_COUNTS: HuntStatusCounts = { active: 0, stopping: 0, stopped: 0 };

export function countDeploymentStatuses(entries: readonly { readonly status: string }[]): DeploymentStatusCounts {
  const c: DeploymentStatusCounts = { ...EMPTY_DEPLOYMENT_STATUS_COUNTS };
  for (const e of entries) {
    switch (e.status) {
      case "active":
        c.active += 1;
        break;
      case "stopping":
        c.stopping += 1;
        break;
      case "stopped":
        c.stopped += 1;
        break;
      case "passed":
        c.passed += 1;
        break;
      case "breached":
        c.breached += 1;
        break;
    }
  }
  return c;
}

export function countHuntStatuses(entries: readonly { readonly status: string }[]): HuntStatusCounts {
  const c: HuntStatusCounts = { ...EMPTY_HUNT_STATUS_COUNTS };
  for (const e of entries) {
    switch (e.status) {
      case "active":
        c.active += 1;
        break;
      case "stopping":
        c.stopping += 1;
        break;
      case "stopped":
        c.stopped += 1;
        break;
    }
  }
  return c;
}
