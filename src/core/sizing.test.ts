import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { edgeOf, MIN_SIZED_TRADES, runScores, sizeByEdge, sizeTogether, STARTER_RISK_BPS, type Edge, type FilledOrder } from "./sizing.js";

const USD = 1_000_000n;
const P = 100_000_000n;
const NONE: Edge = { trades: 0, wins: 0, expectancy: 0, sharpe: 0 };
const scores = (max: number) => fc.array(fc.double({ min: -1.5, max: 5, noNaN: true }), { maxLength: max });

describe("a validation's record and a run's together", () => {
  // MN-KS-1, MN-KS-3: whatever the two records say, the size stays under the cap and under a quarter of Kelly.
  it("is the size of both lists in one, and never above its cap (MN-KS-1, MN-KS-3)", () => {
    fc.assert(
      fc.property(scores(60), scores(60), fc.integer({ min: 1, max: 200 }), (tests, run, cap) => {
        const { edge, sizing } = sizeTogether(edgeOf(tests), run, cap);
        const [plain, all] = [sizeByEdge([...tests, ...run], cap), edgeOf([...tests, ...run])];
        expect([edge.trades, edge.wins]).toEqual([all.trades, all.wins]);
        expect(sizing.riskBps).toBeLessThanOrEqual(cap);
        expect(sizing.riskBps).toBeLessThanOrEqual(Math.max(STARTER_RISK_BPS, sizing.kellyBps / 4));
        // An average of nothing keeps no spread to work back from, so only a record that made money is compared.
        if (tests.length > 0 && edgeOf(tests).sharpe < 1e-3) return;
        // On the edge between two answers a last digit decides, so those are left out.
        const t2 = all.sharpe ** 2 * all.trades;
        if (Math.abs(all.expectancy) < 1e-6 || Math.abs(t2 - 1) < 1e-6) return;
        expect(sizing.basis).toBe(plain.basis);
        expect(Math.abs(sizing.riskBps - plain.riskBps)).toBeLessThanOrEqual(1);
        expect(Math.abs(sizing.kellyBps - plain.kellyBps)).toBeLessThanOrEqual(1);
      }),
      { numRuns: runs(1_000) },
    );
  });
  it("moves with the run: losses cut it, and too few trades size nothing", () => {
    const tests = edgeOf(Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 2 : -1)));
    const at = (run: readonly number[]) => sizeTogether(tests, run, 200).sizing;
    expect(at([])).toEqual(sizeByEdge(Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 2 : -1)), 200));
    expect(at([-1, -1]).confidenceBps).toBeLessThan(at([]).confidenceBps);
    expect(at(Array.from({ length: 12 }, () => -1)).basis).toBe("none");
    expect(sizeTogether(NONE, [], 50)).toEqual({ edge: NONE, sizing: sizeByEdge([], 50) });
    expect(sizeTogether(NONE, Array.from({ length: MIN_SIZED_TRADES - 1 }, (_, i) => 1 + (i % 2)), 200).sizing.basis).toBe("unproven");
    expect(sizeTogether(NONE, Array.from({ length: MIN_SIZED_TRADES }, (_, i) => 1 + (i % 2)), 200).sizing.basis).toBe("measured");
    // The same result every time has no spread, so nothing says how sure it is.
    expect(sizeTogether(NONE, Array.from({ length: 30 }, () => 0.1), 200).edge.sharpe).toBe(0);
  });
});

describe("a run's own trades in R", () => {
  const open = (over: Partial<FilledOrder> = {}): FilledOrder => ({ kind: "open", size: 10n * USD, price: 100n * P, stop: 99n * P, pnl: null, balanceBefore: 5_000n * USD, ...over });
  const close = (pnl: bigint): FilledOrder => ({ kind: "close", size: 10n * USD, price: 100n * P, stop: null, pnl, balanceBefore: 5_000n * USD });
  // $1,000 with a stop 1% away and 14 bps of cost loses about $11.40 at its stop.
  const one = (pnl: bigint): number => runScores([open(), close(pnl)], null)[0] ?? NaN;
  it("scores by what the stop would have lost", () => {
    const perR = 1 / one(1n * USD);
    expect(perR).toBeGreaterThan(10);
    expect(perR).toBeLessThan(13);
    expect(one(-20n * USD)).toBeCloseTo(-20 / perR, 2);
    expect(runScores([open({ stop: 101n * P }), close(5n * USD)], null)).toEqual([one(5n * USD)]);
    expect(runScores([open({ stop: 98n * P }), close(5n * USD)], null)[0]).toBeLessThan(one(5n * USD));
  });
  it("reads a trade the venue closed from the balance, and leaves an open one out", () => {
    const closedThere = [open(), open({ balanceBefore: 5_007n * USD })];
    expect(runScores(closedThere, null)).toEqual([one(7n * USD)]);
    expect(runScores(closedThere, 5_004n * USD)).toEqual([one(7n * USD), one(-3n * USD)]);
    expect(runScores([open(), close(2n * USD)], 9_999n * USD)).toEqual([one(2n * USD)]);
    expect(runScores([close(2n * USD), open({ stop: null }), close(1n * USD), open({ price: 0n }), close(1n * USD)], null)).toEqual([]);
    expect(runScores([], 1n)).toEqual([]);
  });
  // Rounded against the trade: a stop between two basis points counts as the further one.
  it("never scores a win better than it was", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1_000n, max: 10n ** 12n }), fc.bigInt({ min: 1n, max: 10n ** 9n }), fc.integer({ min: 1, max: 5_000 }), fc.bigInt({ min: 0n, max: 10n ** 12n }), (price, size, away, pnl) => {
        const stop = price - (price * BigInt(away)) / 10_000n;
        fc.pre(stop < price);
        const [r = NaN] = runScores([open({ price, size, stop }), close(pnl)], null);
        const lossOfPrice = Number(((price - stop) * size) / P);
        if (lossOfPrice > 0) expect(r).toBeLessThanOrEqual(Number(pnl) / lossOfPrice + 1e-3);
        expect(r).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: runs(500) },
    );
  });
});
