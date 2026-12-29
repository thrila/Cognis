import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  addFigure,
  countDeploymentStatuses,
  countHuntStatuses,
  DEPLOYMENT_MODES,
  DEPLOYMENT_STATUSES,
  EMPTY_BUCKET,
  HUNT_MODES,
  HUNT_STATUSES,
  isRunning,
  sumDeployments,
  sumHunts,
  type Bucket,
  type DeploymentFigure,
  type DeploymentMode,
  type Figure,
  type HuntFigure,
} from "./portfolio.js";

const big = fc.bigInt({ min: -(10n ** 18n), max: 10n ** 18n });

const figureArb = <M extends string>(modes: readonly M[]): fc.Arbitrary<Figure<M>> =>
  fc.record({
    mode: fc.constantFrom(...modes),
    status: fc.constantFrom("active", "stopping", "stopped", "passed", "breached"),
    starting: big,
    equity: big,
  });

const depArb: fc.Arbitrary<DeploymentFigure> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 8 }),
  name: fc.string(),
  createdAt: fc.nat(),
  market: fc.constantFrom("SOL", ""),
  own: fc.boolean(),
  symbol: fc.constantFrom("SOL", "ETH", ""),
  mode: fc.constantFrom(...DEPLOYMENT_MODES),
  status: fc.constantFrom(...DEPLOYMENT_STATUSES),
  starting: big,
  equity: big,
});

const huntArb: fc.Arbitrary<HuntFigure> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 8 }),
  name: fc.string(),
  createdAt: fc.nat(),
  mode: fc.constantFrom(...HUNT_MODES),
  status: fc.constantFrom(...HUNT_STATUSES),
  starting: big,
  equity: big,
});

const sumOf = <M extends string>(entries: readonly Figure<M>[], mode: M): { starting: bigint; equity: bigint; count: number; running: number } => {
  const mine = entries.filter((e) => e.mode === mode);
  return {
    count: mine.length,
    running: mine.filter((e) => e.status === "active" || e.status === "stopping").length,
    starting: mine.reduce((s, e) => s + e.starting, 0n),
    equity: mine.reduce((s, e) => s + e.equity, 0n),
  };
};

const checkBucket = (b: Bucket, expected: { count: number; running: number; starting: bigint; equity: bigint }): void => {
  expect(b.count).toBe(expected.count);
  expect(b.running).toBe(expected.running);
  expect(b.starting).toBe(expected.starting);
  expect(b.equity).toBe(expected.equity);
  expect(b.pnl).toBe(expected.equity - expected.starting);
};

describe("portfolio totals", () => {
  it("is all zero with no records", () => {
    expect(sumDeployments([])).toEqual({ paper: EMPTY_BUCKET, sandbox: EMPTY_BUCKET, live: EMPTY_BUCKET });
    expect(sumHunts([])).toEqual({ paper: EMPTY_BUCKET, live: EMPTY_BUCKET });
    expect(countDeploymentStatuses([])).toEqual({ active: 0, stopping: 0, stopped: 0, passed: 0, breached: 0 });
    expect(countHuntStatuses([])).toEqual({ active: 0, stopping: 0, stopped: 0 });
    expect(addFigure(EMPTY_BUCKET, { mode: "paper", status: "stopped", starting: 7n, equity: 9n })).toEqual({ count: 1, running: 0, starting: 7n, equity: 9n, pnl: 2n });
  });

  it("treats active and stopping as running, and nothing else", () => {
    for (const s of ["active", "stopping"]) expect(isRunning(s)).toBe(true);
    for (const s of ["stopped", "passed", "breached", "paused", ""]) expect(isRunning(s)).toBe(false);
  });

  it("property — each mode holds its own count, running count and bigint sums", () => {
    fc.assert(
      fc.property(fc.array(depArb, { maxLength: 30 }), (entries) => {
        const totals = sumDeployments(entries);
        for (const mode of DEPLOYMENT_MODES) checkBucket(totals[mode], sumOf(entries, mode));
        // A paper-only list leaves sandbox and live at zero.
        const paperOnly = entries.filter((e) => e.mode === "paper");
        const only = sumDeployments(paperOnly);
        expect(only.sandbox).toEqual(EMPTY_BUCKET);
        expect(only.live).toEqual(EMPTY_BUCKET);
      }),
    );
  });

  it("property — adding up is independent of order", () => {
    fc.assert(
      fc.property(fc.array(depArb, { maxLength: 30 }), fc.array(huntArb, { maxLength: 30 }), (deps, hunts) => {
        expect(sumDeployments([...deps].reverse())).toEqual(sumDeployments(deps));
        expect(sumHunts([...hunts].reverse())).toEqual(sumHunts(hunts));
      }),
    );
  });

  it("property — hunts total only in paper and live, with the same arithmetic", () => {
    fc.assert(
      fc.property(fc.array(huntArb, { maxLength: 30 }), (hunts) => {
        const totals = sumHunts(hunts);
        for (const mode of HUNT_MODES) checkBucket(totals[mode], sumOf(hunts, mode));
        const paperOnly = sumHunts(hunts.filter((h) => h.mode === "paper"));
        expect(paperOnly.live).toEqual(EMPTY_BUCKET);
      }),
    );
  });

  it("property — status tallies count every known status once and ignore anything else", () => {
    const weirdArb = fc.record({ status: fc.constantFrom("unknown", "paused", "cancelled", "") });
    fc.assert(
      fc.property(fc.array(depArb, { maxLength: 25 }), fc.array(weirdArb, { maxLength: 25 }), (deps, weird) => {
        const counts = countDeploymentStatuses([...deps, ...weird]);
        for (const s of DEPLOYMENT_STATUSES) expect(counts[s]).toBe(deps.filter((d) => d.status === s).length);
        expect(counts.active + counts.stopping + counts.stopped + counts.passed + counts.breached).toBe(deps.length);
      }),
    );
    fc.assert(
      fc.property(fc.array(huntArb, { maxLength: 25 }), (hunts) => {
        const counts = countHuntStatuses(hunts);
        for (const s of HUNT_STATUSES) expect(counts[s]).toBe(hunts.filter((h) => h.status === s).length);
        expect(counts.active + counts.stopping + counts.stopped).toBe(hunts.length);
      }),
    );
  });

  it("property — addFigure is a pure step: count grows by one, running by whether it is running", () => {
    fc.assert(
      fc.property(
        fc.record({ count: fc.nat(1_000), running: fc.nat(1_000), starting: big, equity: big, pnl: big }),
        figureArb<DeploymentMode>(DEPLOYMENT_MODES),
        (b, f) => {
          const next = addFigure(b, f);
          expect(next.count).toBe(b.count + 1);
          expect(next.running).toBe(b.running + (isRunning(f.status) ? 1 : 0));
          expect(next.starting).toBe(b.starting + f.starting);
          expect(next.equity).toBe(b.equity + f.equity);
          expect(next.pnl).toBe(b.pnl + f.equity - f.starting);
          expect(b.count).toBe(next.count - 1);
        },
      ),
    );
  });

  it("property — pnl never changes when the same amount is added to starting and equity", () => {
    fc.assert(
      fc.property(fc.array(depArb, { maxLength: 20 }), big, (entries, shift) => {
        const before = sumDeployments(entries);
        const after = sumDeployments(entries.map((e) => ({ ...e, starting: e.starting + shift, equity: e.equity + shift })));
        for (const mode of DEPLOYMENT_MODES) {
          expect(after[mode].pnl).toBe(before[mode].pnl);
          expect(after[mode].starting).toBe(before[mode].starting + shift * BigInt(before[mode].count));
        }
      }),
    );
  });
});

describe("portfolio hand-worked example", () => {
  it("totals two paper deployments, one live and one sandbox", () => {
    const entries: Figure<DeploymentMode>[] = [
      { mode: "paper", status: "active", starting: 10_000_000_000n, equity: 10_500_000_000n },
      { mode: "paper", status: "breached", starting: 5_000_000_000n, equity: 4_800_000_000n },
      { mode: "live", status: "stopping", starting: 25_000_000_000n, equity: 26_000_000_000n },
      { mode: "sandbox", status: "stopped", starting: 10_000_000_000n, equity: 10_000_000_000n },
    ];
    const totals = sumDeployments(entries);
    checkBucket(totals.paper, { count: 2, running: 1, starting: 15_000_000_000n, equity: 15_300_000_000n });
    checkBucket(totals.live, { count: 1, running: 1, starting: 25_000_000_000n, equity: 26_000_000_000n });
    checkBucket(totals.sandbox, { count: 1, running: 0, starting: 10_000_000_000n, equity: 10_000_000_000n });
    expect(totals.paper.pnl).toBe(300_000_000n);
    expect(totals.live.pnl).toBe(1_000_000_000n);
    expect(totals.sandbox.pnl).toBe(0n);
  });
});
