import type { Clock } from "../platform/clock.js";
import { pnlCurve, stepFor, type CurvePoint, type CurveRecord } from "../core/pnl-curve.js";
import { countDeploymentStatuses, countHuntStatuses, isRunning, sumDeployments, sumHunts, type Bucket, type DeploymentFigure, type HuntFigure, type DeploymentStatusCounts, type HuntStatusCounts, type DeploymentMode, type HuntMode } from "../core/portfolio.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { usd } from "./execution.js";
import { sol } from "./hunts.js";

// Portfolio (SPEC.md "Profiles and portfolio"): one read of the caller's own stored records.
// No venue, wallet or price feed is asked, nothing is changed, and USD and SOL never mix.

export const PORTFOLIO_NOTE =
  "Your own stored records, as each run last wrote them. No venue, wallet or price feed was asked, and nothing was changed. USD and SOL are totalled separately, never converted; live figures are not a withdrawal value.";

export interface PortfolioDeps {
  readonly deployments: { deploymentFigures(userId: string): Promise<readonly DeploymentFigure[]> };
  readonly hunts: { huntFigures(userId: string): Promise<readonly HuntFigure[]> };
  readonly assets: { list(userId: string): Promise<readonly { readonly kind: "perp" | "token" }[]> };
  readonly connections: { connections(userId: string): Promise<readonly { readonly mode: "sandbox" | "live" }[]> };
  readonly curves: { deployments(userId: string, stepMs: number): Promise<readonly CurveRecord[]>; hunts(userId: string, stepMs: number): Promise<readonly CurveRecord[]> };
  readonly clock: Clock;
}

/** [when, P&L] pairs, oldest first; empty when nothing ran in that mode. */
type Curve = readonly (readonly [number, string])[];
export interface CurvesView {
  readonly usd: Readonly<Record<DeploymentMode, Curve>>;
  readonly sol: Readonly<Record<HuntMode, Curve>>;
}
/** What a public page may draw on: the person's own paper runs and nothing else. */
export interface PaperBook {
  readonly deployments: readonly DeploymentFigure[];
  readonly hunts: readonly HuntFigure[];
  readonly usd: readonly CurvePoint[];
  readonly sol: readonly CurvePoint[];
}

const bucketUsd = (b: Bucket) => ({
  count: b.count,
  running: b.running,
  starting_usd: usd(b.starting),
  equity_usd: usd(b.equity),
  pnl_usd: usd(b.pnl),
});

const bucketSol = (b: Bucket) => ({
  count: b.count,
  running: b.running,
  starting_sol: sol(b.starting),
  equity_sol: sol(b.equity),
  pnl_sol: sol(b.pnl),
});

export interface PortfolioView {
  readonly at: number;
  readonly deployments: {
    readonly count: number;
    readonly running: number;
    readonly by_mode: { readonly paper: ReturnType<typeof bucketUsd>; readonly sandbox: ReturnType<typeof bucketUsd>; readonly live: ReturnType<typeof bucketUsd> };
    readonly by_status: DeploymentStatusCounts;
    readonly items: readonly { readonly id: string; readonly name: string; readonly mode: string; readonly status: string; readonly symbol: string; readonly starting_usd: string; readonly equity_usd: string; readonly pnl_usd: string }[];
  };
  readonly hunts: {
    readonly count: number;
    readonly running: number;
    readonly by_mode: { readonly paper: ReturnType<typeof bucketSol>; readonly live: ReturnType<typeof bucketSol> };
    readonly by_status: HuntStatusCounts;
    readonly items: readonly { readonly id: string; readonly name: string; readonly mode: string; readonly status: string; readonly starting_sol: string; readonly equity_sol: string; readonly pnl_sol: string }[];
  };
  readonly watchlist: { readonly total: number; readonly perps: number; readonly tokens: number };
  readonly connections: { readonly total: number; readonly sandbox: number; readonly live: number };
  readonly note: string;
}

export class PortfolioService {
  constructor(private readonly d: PortfolioDeps) {}

  async get(userId: string): Promise<Result<PortfolioView>> {
    try {
      const [deployments, hunts, assets, connections] = await Promise.all([
        this.d.deployments.deploymentFigures(userId),
        this.d.hunts.huntFigures(userId),
        this.d.assets.list(userId),
        this.d.connections.connections(userId),
      ]);
      const dTotals = sumDeployments(deployments);
      const hTotals = sumHunts(hunts);
      const perps = assets.filter((a) => a.kind === "perp").length;
      const sandbox = connections.filter((c) => c.mode === "sandbox").length;
      const live = connections.filter((c) => c.mode === "live").length;
      return ok({
        at: this.d.clock.now(),
        deployments: {
          count: deployments.length,
          running: deployments.filter((x) => isRunning(x.status)).length,
          by_mode: { paper: bucketUsd(dTotals.paper), sandbox: bucketUsd(dTotals.sandbox), live: bucketUsd(dTotals.live) },
          by_status: countDeploymentStatuses(deployments),
          items: deployments.map((x) => ({
            id: x.id,
            name: x.name,
            mode: x.mode,
            status: x.status,
            symbol: x.symbol,
            starting_usd: usd(x.starting),
            equity_usd: usd(x.equity),
            pnl_usd: usd(x.equity - x.starting),
          })),
        },
        hunts: {
          count: hunts.length,
          running: hunts.filter((x) => isRunning(x.status)).length,
          by_mode: { paper: bucketSol(hTotals.paper), live: bucketSol(hTotals.live) },
          by_status: countHuntStatuses(hunts),
          items: hunts.map((x) => ({
            id: x.id,
            name: x.name,
            mode: x.mode,
            status: x.status,
            starting_sol: sol(x.starting),
            equity_sol: sol(x.equity),
            pnl_sol: sol(x.equity - x.starting),
          })),
        },
        watchlist: { total: assets.length, perps, tokens: assets.length - perps },
        connections: { total: connections.length, sandbox, live },
        note: PORTFOLIO_NOTE,
      });
    } catch (e) {
      console.error(`portfolio: ${e instanceof Error ? `${e.name}: ${e.message}` : "failed"}`);
      return fail(appError("internal", "your portfolio could not be read", { fix: "try again in a minute" }));
    }
  }

  /** What the runs `keep` lets through recorded. The step follows those runs alone, so a public line says nothing of the others. */
  private async records(userId: string, now: number, keep: (x: DeploymentFigure | HuntFigure) => boolean) {
    const [allDeployments, allHunts] = await Promise.all([this.d.deployments.deploymentFigures(userId), this.d.hunts.huntFigures(userId)]);
    const deployments = allDeployments.filter(keep);
    const hunts = allHunts.filter(keep);
    const step = stepFor(now - Math.min(now, ...deployments.map((x) => x.createdAt), ...hunts.map((x) => x.createdAt)));
    const [usdRecords, solRecords] = await Promise.all([deployments.length === 0 ? [] : this.d.curves.deployments(userId, step), hunts.length === 0 ? [] : this.d.curves.hunts(userId, step)]);
    return { deployments, hunts, step, usdRecords, solRecords };
  }

  /** P&L over time, one line a mode: the same runs `get` totals, so each line ends on its total. */
  async curves(userId: string): Promise<CurvesView> {
    const now = this.d.clock.now();
    const r = await this.records(userId, now, () => true);
    const inUsd = (mode: DeploymentMode): Curve => pnlCurve(r.deployments.filter((x) => x.mode === mode), r.usdRecords, r.step, now).map((p) => [p.at, usd(p.pnl)]);
    const inSol = (mode: HuntMode): Curve => pnlCurve(r.hunts.filter((x) => x.mode === mode), r.solRecords, r.step, now).map((p) => [p.at, sol(p.pnl)]);
    return { usd: { paper: inUsd("paper"), sandbox: inUsd("sandbox"), live: inUsd("live") }, sol: { paper: inSol("paper"), live: inSol("live") } };
  }

  /** The person's own strategies on paper. Sandbox, live and borrowed ones are dropped here (MN-PR-4). */
  async paper(userId: string): Promise<PaperBook> {
    const now = this.d.clock.now();
    const { deployments, hunts, step, usdRecords, solRecords } = await this.records(userId, now, (x) => x.mode === "paper" && (!("own" in x) || x.own));
    return { deployments, hunts, usd: pnlCurve(deployments, usdRecords, step, now), sol: pnlCurve(hunts, solRecords, step, now) };
  }
}
