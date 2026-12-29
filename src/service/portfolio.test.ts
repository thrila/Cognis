import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeploymentFigure, DeploymentMode, HuntFigure, HuntStatus } from "../core/portfolio.js";
import { fixedClock } from "../platform/clock.js";
import { PORTFOLIO_NOTE, PortfolioService, type PortfolioDeps, type PortfolioView } from "./portfolio.js";

const T0 = 1_700_000_000_000;
const U = "usr_aaaaaaaaaa";
const OTHER = "usr_bbbbbbbbbb";

const dep = (over: Partial<DeploymentFigure> = {}): DeploymentFigure => ({ id: "dep_aaaaaaaaaa", name: "SOL breakout", createdAt: T0 - 3_600_000, market: "SOL", own: true, symbol: "SOL", mode: "paper", status: "active", starting: 100_000_000n, equity: 105_500_000n, ...over });
const hunt = (over: Partial<HuntFigure> = {}): HuntFigure => ({ id: "hunt_aaaaaaaaaa", name: "new tokens", createdAt: T0 - 3_600_000, mode: "paper", status: "active", starting: 1_000_000_000n, equity: 1_250_000_000n, ...over });

interface World {
  deployments: readonly DeploymentFigure[];
  hunts: readonly HuntFigure[];
  assets: readonly { readonly kind: "perp" | "token" }[];
  connections: readonly { readonly mode: "sandbox" | "live" }[];
}

const noCurves = { deployments: () => Promise.resolve([]), hunts: () => Promise.resolve([]) };
const service = (w: World, seen: string[] = []): PortfolioService => {
  const deps: PortfolioDeps = {
    deployments: { deploymentFigures: (userId) => (seen.push(`dep:${userId}`), Promise.resolve(w.deployments)) },
    hunts: { huntFigures: (userId) => (seen.push(`hunt:${userId}`), Promise.resolve(w.hunts)) },
    assets: { list: (userId) => (seen.push(`assets:${userId}`), Promise.resolve(w.assets)) },
    connections: { connections: (userId) => (seen.push(`conn:${userId}`), Promise.resolve(w.connections)) },
    curves: noCurves,
    clock: fixedClock(T0),
  };
  return new PortfolioService(deps);
};
const empty: World = { deployments: [], hunts: [], assets: [], connections: [] };
const read = async (s: PortfolioService, userId = U): Promise<PortfolioView> => {
  const r = await s.get(userId);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const zeroUsd = { count: 0, running: 0, starting_usd: "0.00", equity_usd: "0.00", pnl_usd: "0.00" };
const zeroSol = { count: 0, running: 0, starting_sol: "0.00", equity_sol: "0.00", pnl_sol: "0.00" };

afterEach(() => vi.restoreAllMocks());

describe("portfolio service", () => {
  it("returns zero totals (not an error) when the user has nothing", async () => {
    const seen: string[] = [];
    const v = await read(service(empty, seen));
    expect(v).toEqual({
      at: T0,
      deployments: { count: 0, running: 0, by_mode: { paper: zeroUsd, sandbox: zeroUsd, live: zeroUsd }, by_status: { active: 0, stopping: 0, stopped: 0, passed: 0, breached: 0 }, items: [] },
      hunts: { count: 0, running: 0, by_mode: { paper: zeroSol, live: zeroSol }, by_status: { active: 0, stopping: 0, stopped: 0 }, items: [] },
      watchlist: { total: 0, perps: 0, tokens: 0 },
      connections: { total: 0, sandbox: 0, live: 0 },
      note: PORTFOLIO_NOTE,
    });
    expect(seen).toEqual([`dep:${U}`, `hunt:${U}`, `assets:${U}`, `conn:${U}`]);
  });

  it("totals deployments per mode in micro-USDC and never across modes", async () => {
    const v = await read(
      service({
        ...empty,
        deployments: [
          dep(),
          dep({ id: "dep_bbbbbbbbbb", name: "ETH range", symbol: "ETH", mode: "paper", status: "breached", starting: 50_000_000n, equity: 49_500_000n }),
          dep({ id: "dep_cccccccccc", name: "sandbox run", symbol: "BTC", mode: "sandbox", status: "stopped", starting: 10_000_000_000n, equity: 10_000_000_000n }),
          dep({ id: "dep_dddddddddd", name: "live run", symbol: "SOL", mode: "live", status: "stopping", starting: 1_000_000_000n, equity: 999_750_000n }),
        ],
      }),
    );
    expect(v.deployments.count).toBe(4);
    expect(v.deployments.running).toBe(2);
    expect(v.deployments.by_mode).toEqual({
      paper: { count: 2, running: 1, starting_usd: "150.00", equity_usd: "155.00", pnl_usd: "5.00" },
      sandbox: { count: 1, running: 0, starting_usd: "10000.00", equity_usd: "10000.00", pnl_usd: "0.00" },
      live: { count: 1, running: 1, starting_usd: "1000.00", equity_usd: "999.75", pnl_usd: "-0.25" },
    });
    expect(v.deployments.by_status).toEqual({ active: 1, stopping: 1, stopped: 1, passed: 0, breached: 1 });
    expect(v.deployments.items).toEqual([
      { id: "dep_aaaaaaaaaa", name: "SOL breakout", mode: "paper", status: "active", symbol: "SOL", starting_usd: "100.00", equity_usd: "105.50", pnl_usd: "5.50" },
      { id: "dep_bbbbbbbbbb", name: "ETH range", mode: "paper", status: "breached", symbol: "ETH", starting_usd: "50.00", equity_usd: "49.50", pnl_usd: "-0.50" },
      { id: "dep_cccccccccc", name: "sandbox run", mode: "sandbox", status: "stopped", symbol: "BTC", starting_usd: "10000.00", equity_usd: "10000.00", pnl_usd: "0.00" },
      { id: "dep_dddddddddd", name: "live run", mode: "live", status: "stopping", symbol: "SOL", starting_usd: "1000.00", equity_usd: "999.75", pnl_usd: "-0.25" },
    ]);
  });

  it("totals hunts per mode in SOL, apart from USD", async () => {
    const v = await read(
      service({
        ...empty,
        hunts: [
          hunt(),
          hunt({ id: "hunt_bbbbbbbbbb", name: "second paper", status: "stopped", starting: 500_000_000n, equity: 250_000_000n }),
          hunt({ id: "hunt_cccccccccc", name: "live one", mode: "live", status: "stopping", starting: 2_000_000_000n, equity: 2_500_000_000n }),
        ],
      }),
    );
    expect(v.hunts.count).toBe(3);
    expect(v.hunts.running).toBe(2);
    expect(v.hunts.by_mode).toEqual({
      paper: { count: 2, running: 1, starting_sol: "1.50", equity_sol: "1.50", pnl_sol: "0.00" },
      live: { count: 1, running: 1, starting_sol: "2.00", equity_sol: "2.50", pnl_sol: "0.50" },
    });
    expect(v.hunts.by_status).toEqual({ active: 1, stopping: 1, stopped: 1 });
    expect(v.hunts.items).toEqual([
      { id: "hunt_aaaaaaaaaa", name: "new tokens", mode: "paper", status: "active", starting_sol: "1.00", equity_sol: "1.25", pnl_sol: "0.25" },
      { id: "hunt_bbbbbbbbbb", name: "second paper", mode: "paper", status: "stopped", starting_sol: "0.50", equity_sol: "0.25", pnl_sol: "-0.25" },
      { id: "hunt_cccccccccc", name: "live one", mode: "live", status: "stopping", starting_sol: "2.00", equity_sol: "2.50", pnl_sol: "0.50" },
    ]);
  });

  it("counts the watchlist by kind and connections by mode without exposing any connection detail", async () => {
    const v = await read(service({ ...empty, assets: [{ kind: "perp" }, { kind: "perp" }, { kind: "token" }], connections: [{ mode: "live" }, { mode: "sandbox" }, { mode: "live" }] }));
    expect(v.watchlist).toEqual({ total: 3, perps: 2, tokens: 1 });
    expect(v.connections).toEqual({ total: 3, sandbox: 1, live: 2 });
    expect(JSON.stringify(v.connections)).not.toMatch(/key|hint|account|label/i);
  });

  it("reads only the caller's own records (MN-PO-3)", async () => {
    const worlds = new Map<string, World>([
      [U, { ...empty, deployments: [dep()], hunts: [hunt()] }],
      [OTHER, { ...empty, deployments: [dep({ id: "dep_zzzzzzzzzz", mode: "live", starting: 7_000_000n, equity: 7_000_000n })], hunts: [] }],
    ]);
    const seen: string[] = [];
    const s = new PortfolioService({
      deployments: { deploymentFigures: (id) => (seen.push(`dep:${id}`), Promise.resolve(worlds.get(id)?.deployments ?? [])) },
      hunts: { huntFigures: (id) => (seen.push(`hunt:${id}`), Promise.resolve(worlds.get(id)?.hunts ?? [])) },
      assets: { list: (id) => (seen.push(`assets:${id}`), Promise.resolve(worlds.get(id)?.assets ?? [])) },
      connections: { connections: (id) => (seen.push(`conn:${id}`), Promise.resolve(worlds.get(id)?.connections ?? [])) },
      curves: noCurves,
      clock: fixedClock(T0),
    });
    const a = await read(s, U);
    const b = await read(s, OTHER);
    expect(a.deployments.items.map((i) => i.id)).toEqual(["dep_aaaaaaaaaa"]);
    expect(b.deployments.items.map((i) => i.id)).toEqual(["dep_zzzzzzzzzz"]);
    expect(b.deployments.by_mode.paper).toEqual(zeroUsd);
    expect(b.hunts.count).toBe(0);
    expect(a.hunts.count).toBe(1);
    expect(seen).toEqual([`dep:${U}`, `hunt:${U}`, `assets:${U}`, `conn:${U}`, `dep:${OTHER}`, `hunt:${OTHER}`, `assets:${OTHER}`, `conn:${OTHER}`]);
  });

  it("reports an internal error without throwing when a store fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = new PortfolioService({
      deployments: { deploymentFigures: () => Promise.reject(new Error("db down")) },
      hunts: { huntFigures: () => Promise.resolve([]) },
      assets: { list: () => Promise.resolve([]) },
      connections: { connections: () => Promise.resolve([]) },
      curves: noCurves,
      clock: fixedClock(T0),
    });
    const r = await s.get(U);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("internal");
  });

  it("property — each mode's count and running count match the items sent to it", async () => {
    const big = fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n });
    const depArb: fc.Arbitrary<DeploymentFigure> = fc.record({
      id: fc.string({ minLength: 1, maxLength: 8 }),
      name: fc.string(),
      createdAt: fc.nat(),
      market: fc.constantFrom("SOL", ""),
      own: fc.boolean(),
      symbol: fc.constantFrom("SOL", "ETH", ""),
      mode: fc.constantFrom<DeploymentMode>("paper", "sandbox", "live"),
      status: fc.constantFrom("active", "stopping", "stopped", "passed", "breached"),
      starting: big,
      equity: big,
    });
    const huntArb: fc.Arbitrary<HuntFigure> = fc.record({
      id: fc.string({ minLength: 1, maxLength: 8 }),
      name: fc.string(),
      createdAt: fc.nat(),
      mode: fc.constantFrom("paper", "live"),
      status: fc.constantFrom<HuntStatus>("active", "stopping", "stopped"),
      starting: big,
      equity: big,
    });
    await fc.assert(
      fc.asyncProperty(fc.array(depArb, { maxLength: 15 }), fc.array(huntArb, { maxLength: 15 }), async (deps, hunts) => {
        const v = await read(service({ ...empty, deployments: deps, hunts }));
        expect(v.deployments.count).toBe(deps.length);
        expect(v.deployments.items).toHaveLength(deps.length);
        for (const mode of ["paper", "sandbox", "live"] as const) {
          const mine = deps.filter((d) => d.mode === mode);
          expect(v.deployments.by_mode[mode].count).toBe(mine.length);
          expect(v.deployments.by_mode[mode].running).toBe(mine.filter((d) => d.status === "active" || d.status === "stopping").length);
        }
        expect(v.hunts.count).toBe(hunts.length);
        expect(v.hunts.items).toHaveLength(hunts.length);
        for (const mode of ["paper", "live"] as const) {
          const mine = hunts.filter((h) => h.mode === mode);
          expect(v.hunts.by_mode[mode].count).toBe(mine.length);
          expect(v.hunts.by_mode[mode].running).toBe(mine.filter((h) => h.status === "active" || h.status === "stopping").length);
        }
      }),
      { numRuns: 40 },
    );
  });

  it("curves keep modes and currencies apart, and each ends on its total", async () => {
    const s = new PortfolioService({
      deployments: { deploymentFigures: () => Promise.resolve([dep({ id: "a" }), dep({ id: "b", mode: "live", starting: 10_000_000n, equity: 7_000_000n })]) },
      hunts: { huntFigures: () => Promise.resolve([hunt({ id: "h" })]) },
      assets: { list: () => Promise.resolve([]) },
      connections: { connections: () => Promise.resolve([]) },
      curves: {
        deployments: () => Promise.resolve([{ run: "a", at: T0 - 600_000, equity: 101_000_000n }, { run: "b", at: T0 - 300_000, equity: 9_000_000n }]),
        hunts: () => Promise.resolve([{ run: "h", at: T0 - 120_000, equity: 900_000_000n }]),
      },
      clock: fixedClock(T0),
    });
    expect(await s.curves(U)).toEqual({
      usd: { paper: [[T0 - 600_000, "1.00"], [T0, "5.50"]], sandbox: [], live: [[T0 - 300_000, "-1.00"], [T0, "-3.00"]] },
      sol: { paper: [[T0 - 120_000, "-0.10"], [T0, "0.25"]], live: [] },
    });
  });

  it("paper() keeps only the person's own paper runs, and its step ignores the rest (MN-PR-4)", async () => {
    const steps: number[] = [];
    const DAY = 86_400_000;
    const s = new PortfolioService({
      deployments: { deploymentFigures: () => Promise.resolve([dep({ id: "mine", createdAt: T0 - DAY }), dep({ id: "borrowed", own: false }), dep({ id: "sandbox", mode: "sandbox" }), dep({ id: "live", mode: "live", createdAt: T0 - 100 * DAY })]) },
      hunts: { huntFigures: () => Promise.resolve([hunt({ id: "h" }), hunt({ id: "hl", mode: "live" })]) },
      assets: { list: () => Promise.resolve([]) },
      connections: { connections: () => Promise.resolve([]) },
      curves: { deployments: (_u, step) => (steps.push(step), Promise.resolve([{ run: "live", at: T0 - 1_000, equity: 0n }, { run: "borrowed", at: T0 - 2_000, equity: 0n }])), hunts: () => Promise.resolve([]) },
      clock: fixedClock(T0),
    });
    const p = await s.paper(U);
    expect(p.deployments.map((x) => x.id)).toEqual(["mine"]);
    expect(p.hunts.map((x) => x.id)).toEqual(["h"]);
    expect(p.usd).toEqual([{ at: T0, pnl: 5_500_000n }]);
    expect(steps).toEqual([DAY / 200]);
  });
});
