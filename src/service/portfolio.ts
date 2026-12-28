import type { Clock } from "../platform/clock.js";
import { countDeploymentStatuses, countHuntStatuses, isRunning, sumDeployments, sumHunts, type Bucket, type DeploymentFigure, type HuntFigure, type DeploymentStatusCounts, type HuntStatusCounts } from "../core/portfolio.js";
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
  readonly clock: Clock;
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
}
