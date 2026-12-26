import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runBacktest } from "./backtest.js";
import { defaultPolicy, type ProgramRules } from "./guardrails.js";
import { EXAMPLE_PLAYBOOK, parsePlaybook, type Candle, type Playbook } from "./playbook.js";
import { beforeSeal, prove, sealedFrom } from "./proof.js";
import { edgeOf, MIN_SIZED_TRADES, sizeByEdge, STARTER_RISK_BPS } from "./sizing.js";

const HOUR = 3_600_000;
const T0 = 20_000 * 86_400_000;
const USD = 1_000_000n;
const RULES: ProgramRules = { id: "squire", name: "Squire", accountSize: 5_000n * USD, fee: 39n * USD, dailyLossBps: 300, maxDrawdownBps: 600, profitTargetBps: 1_000, minTradingDays: 3, bestDayMaxBps: 5_000, profitSplitBps: 8_000 };
const playbook = (): Playbook => {
  const r = parsePlaybook({ ...EXAMPLE_PLAYBOOK, entry: { any: [{ metric: "price", op: ">", value: 0 }] } });
  if (!r.ok) throw new Error("playbook");
  return r.playbook;
};
const tape = (moves: readonly number[]): Candle[] => {
  let p = 100n * 100_000_000n;
  return moves.map((m, i): Candle => {
    const open = p;
    p = (p * BigInt(10_000 + m)) / 10_000n;
    return { time: T0 + i * HOUR, open, close: p, high: open > p ? open : p, low: open < p ? open : p };
  });
};
const input = (candles: readonly Candle[]) => ({ playbook: playbook(), rules: RULES, policy: defaultPolicy(RULES), markets: [{ symbol: "SOL", maxLeverage: 10, candles }] });
const RISING = Array.from({ length: 500 }, (_, i) => (i % 3 === 2 ? -40 : 90));
const moves = fc.array(fc.integer({ min: -90, max: 110 }), { minLength: 200, maxLength: 400, size: "max" });

describe("the validation loop", () => {
  // MN-VAL-1: what came before the seal is the same whatever the sealed bars hold.
  it("decides every round, and the size, without reading a sealed bar", () => {
    let opened = 0;
    fc.assert(
      fc.property(moves, moves, (a, other) => {
        const cut = sealedFrom(a.length);
        const swapped = a.map((m, i) => (i < cut ? m : (other[i % other.length] ?? 0)));
        const [x, y] = [prove(input(tape(a))), prove(input(tape(swapped)))];
        expect([y.rounds, y.test, y.sizing, y.sealed === null]).toEqual([x.rounds, x.test, x.sizing, x.sealed === null]);
        if (x.sealed !== null) opened += 1;
      }),
      { numRuns: 60 },
    );
    expect(opened).toBeGreaterThan(0);
  });

  // MN-VAL-4
  it("passes only with a sealed piece that was played and made money, and never plays it after a failed test", () => {
    fc.assert(
      fc.property(moves, (a) => {
        const p = prove(input(tape(a)));
        expect(p.passed).toBe(p.failures.length === 0);
        if (p.passed) expect(p.sealed?.edge.expectancy).toBeGreaterThan(0);
        if (p.failures.some((f) => f.startsWith("test_"))) expect(p.sealed).toBeNull();
        else expect(p.sealed).not.toBeNull();
      }),
      { numRuns: 60 },
    );
  });

  it("passes a steady edge, fails a falling market, and fails an edge that ends at the seal", () => {
    const good = prove(input(tape(RISING)));
    expect([good.passed, good.rounds.length, good.sizing.basis]).toEqual([true, 3, "measured"]);
    expect(prove(input(tape(RISING.map((m) => -m))))).toMatchObject({ passed: false, sealed: null, sizing: { basis: "none" } });
    const cut = sealedFrom(RISING.length);
    const ended = prove(input(tape(RISING.map((m, i) => (i < cut ? m : -m)))));
    expect(ended.passed).toBe(false);
    expect(ended.failures).toContain("sealed_lost");
    expect(ended.sealed?.edge.expectancy).toBeLessThan(0);
  });

  it("tests each round on the bars right after the ones that sized it, and holds back a fifth", () => {
    const p = prove(input(tape(RISING)));
    expect(p.rounds.map((r) => [(r.testFrom - T0) / HOUR, (r.testTo - T0) / HOUR])).toEqual([[100, 200], [200, 300], [300, 400]]);
    expect([(p.sealedFrom - T0) / HOUR, (p.to - T0) / HOUR, beforeSeal([{ candles: tape(RISING) }])[0]?.candles.length]).toEqual([400, 500, 400]);
    expect(p.test.trades).toBe(p.rounds.reduce((s, r) => s + r.test.trades, 0));
  });
});

describe("a backtest that starts late", () => {
  it("opens nothing before its first bar and starts from a fresh account", () => {
    fc.assert(
      fc.property(moves, fc.integer({ min: 0, max: 190 }), (a, from) => {
        const r = runBacktest({ ...input(tape(a)), from: T0 + from * HOUR });
        for (const t of r.trades) expect(t.openedAt).toBeGreaterThan(T0 + from * HOUR);
        expect([r.from, r.bars]).toEqual([T0 + from * HOUR, a.length - from]);
        expect(r.finalEquity - r.netPnl).toBe(RULES.accountSize);
      }),
      { numRuns: 60 },
    );
  });
});

describe("sizing by edge", () => {
  // MN-VAL-3
  it("never risks more than the cap, nor more than a quarter of Kelly above the starter size", () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: -1.5, max: 5, noNaN: true }), { maxLength: 80 }), fc.integer({ min: 1, max: 200 }), (r, cap) => {
        const s = sizeByEdge(r, cap);
        expect(Number.isInteger(s.riskBps)).toBe(true);
        expect(s.riskBps).toBeGreaterThanOrEqual(1);
        expect(s.riskBps).toBeLessThanOrEqual(cap);
        expect(s.riskBps).toBeLessThanOrEqual(Math.max(STARTER_RISK_BPS, s.kellyBps / 4));
        if (s.basis !== "measured") expect(s.riskBps).toBe(Math.min(cap, STARTER_RISK_BPS));
        if (r.length > 0 && edgeOf(r).expectancy <= 0) expect(s.basis).toBe("none");
      }),
      { numRuns: 1_000 },
    );
  });

  it("sizes a hand-worked record", () => {
    // 12 wins of 2R and 8 losses of 1R: mean 0.8, mean square 2.8, so full Kelly is 28.57%.
    const r = Array.from({ length: 20 }, (_, i) => (i < 12 ? 2 : -1));
    const e = edgeOf(r);
    expect([e.wins, e.expectancy]).toEqual([12, 0.8]);
    // Sample variance 2.16 x 20/19 = 2.27368; Sharpe 0.53055; t squared 5.6296; cut 82.23%.
    expect(e.sharpe).toBeCloseTo(0.53055, 4);
    expect(sizeByEdge(r, 5_000)).toEqual({ basis: "measured", kellyBps: 2_857, confidenceBps: 8_223, riskBps: 587 });
    expect(sizeByEdge(r, 50).riskBps).toBe(50);
  });

  it("does not trust a short record or a noisy one", () => {
    expect(sizeByEdge([], 50)).toEqual({ basis: "unproven", kellyBps: 0, confidenceBps: 0, riskBps: 10 });
    const few = Array.from({ length: MIN_SIZED_TRADES - 1 }, (_, i) => (i % 3 === 0 ? 1 : 2));
    expect(sizeByEdge(few, 50).basis).toBe("unproven");
    expect(sizeByEdge([...few, 2], 50).basis).toBe("measured");
    expect(sizeByEdge(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 3 : -2.9)), 50).basis).toBe("unproven");
    expect(sizeByEdge([-1, -1, 1], 5)).toMatchObject({ basis: "none", riskBps: 5 });
  });
});
