import { isRunning, sumDeployments, sumHunts, type DeploymentFigure, type HuntFigure } from "../core/portfolio.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { Handle } from "../model/profile.js";
import { usd } from "./execution.js";
import { sol } from "./hunts.js";
import type { PortfolioService } from "./portfolio.js";
import type { ProfileService } from "./profile.js";

// Public profile pages (SPEC.md "Profiles and portfolio", MN-PR-1, MN-PR-4). What anyone may see
// of someone who chose to be public is written out field by field here: nothing is passed through.

export interface PublicRun {
  readonly name: string;
  readonly market: string;
  readonly status: string;
  readonly started_at: number;
  readonly pnl: string;
  readonly starting: string;
}
export interface PublicBook {
  readonly count: number;
  readonly running: number;
  readonly starting: string;
  readonly pnl: string;
  readonly runs: readonly PublicRun[];
  readonly curve: readonly (readonly [number, string])[];
}
export interface PublicProfile {
  readonly handle: string;
  readonly display_name: string;
  readonly bio: string;
  /** When the picture was set, so a new one is asked for; null when there is none. */
  readonly picture_at: number | null;
  /** The month the profile was made, such as "2026-12". */
  readonly since: string;
  readonly usd: PublicBook;
  readonly sol: PublicBook;
  readonly note: string;
}

const NOTE = "Simulated paper runs. A good past says nothing certain about what comes next.";
const noOne = (): Result<never> => fail(appError("not_found", "there is no public profile here"));

type Shown = Pick<DeploymentFigure, "name" | "status" | "createdAt" | "starting" | "equity"> & { readonly market: string };
const runsOf = (figures: readonly Shown[], money: (v: bigint) => string): PublicRun[] =>
  figures.map((f) => ({ name: f.name, market: f.market, status: isRunning(f.status) ? "running" : f.status, started_at: f.createdAt, pnl: money(f.equity - f.starting), starting: money(f.starting) }));

export class PeopleService {
  constructor(private readonly d: { readonly profiles: Pick<ProfileService, "publicRow" | "publicPicture">; readonly portfolio: Pick<PortfolioService, "paper"> }) {}

  async page(handle: string): Promise<Result<PublicProfile>> {
    const asked = Handle.safeParse(handle);
    const row = asked.success ? await this.d.profiles.publicRow(asked.data) : null;
    if (row === null || row.handle === null) return noOne();
    const paper = await this.d.portfolio.paper(row.userId);
    const usdTotal = sumDeployments(paper.deployments).paper;
    const solTotal = sumHunts(paper.hunts).paper;
    return ok({
      handle: row.handle,
      display_name: row.displayName,
      bio: row.bio,
      picture_at: row.pictureAt,
      since: new Date(row.createdAt).toISOString().slice(0, 7),
      usd: { count: usdTotal.count, running: usdTotal.running, starting: usd(usdTotal.starting), pnl: usd(usdTotal.pnl), runs: runsOf(paper.deployments, usd), curve: paper.usd.map((p) => [p.at, usd(p.pnl)]) },
      sol: { count: solTotal.count, running: solTotal.running, starting: sol(solTotal.starting), pnl: sol(solTotal.pnl), runs: runsOf(paper.hunts.map((h: HuntFigure) => ({ ...h, market: "Pump.fun" })), sol), curve: paper.sol.map((p) => [p.at, sol(p.pnl)]) },
      note: NOTE,
    });
  }

  async picture(handle: string): Promise<Uint8Array | null> {
    const asked = Handle.safeParse(handle);
    return asked.success ? this.d.profiles.publicPicture(asked.data) : null;
  }
}
