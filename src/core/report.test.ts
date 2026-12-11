import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bar, json, one, P1, settings, shockArb, strategy, tapeArb } from "../../test/fixtures.js";
import { Ratio } from "../model/units.js";
import { runReplay, type RunInput } from "./engine.js";
import { buildReport, canonicalJson, downsample, explain, pctText, STRESS_FORMULA, usdc } from "./report.js";
import type { Shock } from "./scenario.js";
import type { TapeFrame } from "./tape.js";

const START = 10_000_000_000n;
const inputOf = (frames: TapeFrame[], shocks: Shock[]): RunInput => ({ frames, shocks, strategy: strategy(), settings, startCash: START });

describe("amount formatting", () => {
  it("gives exact minor units and a readable form", () => {
    expect(usdc(-612_340_000n)).toEqual({ micro: "-612340000", text: "-612.34 USDC" });
    expect(usdc(1_234_567_890_000n)).toEqual({ micro: "1234567890000", text: "1,234,567.89 USDC" });
    expect(usdc(0n).text).toBe("0.00 USDC");
    expect(pctText(-5_812n)).toBe("-58.12%");
    expect(pctText(5n)).toBe("0.05%");
  });
});

describe("canonicalJson", () => {
  // Invariant: key order never changes the canonical form; bigints become strings.
  it("is independent of key order", () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.oneof(fc.integer(), fc.bigInt(), fc.string(), fc.boolean())), (obj) => {
        const reversed = Object.fromEntries(Object.entries(obj).reverse());
        return canonicalJson(obj) === canonicalJson(reversed);
      }),
    );
    expect(canonicalJson({ b: 1n, a: [true, null, "x"], c: undefined, m: new Map([["k", 2]]) })).toBe('{"a":[true,null,"x"],"b":"1","m":{"k":2}}');
  });
});

describe("downsample", () => {
  // Invariant: never more than max points, keeps both ends, and keeps order.
  it("keeps at most max points including both ends", () => {
    fc.assert(
      fc.property(fc.array(fc.integer(), { maxLength: 2_000 }), fc.integer({ min: 2, max: 300 }), (xs, max) => {
        const out = downsample(xs, max);
        if (xs.length <= max) return json(out) === json(xs);
        return out.length === max && out[0] === xs[0] && out[out.length - 1] === xs[xs.length - 1];
      }),
    );
    expect(downsample([1, 2, 3], 1)).toEqual([1]);
    expect(downsample([1, 2, 3], 0)).toEqual([]);
  });
});

describe("buildReport", () => {
  // MN-RP-1: net P&L equals final equity minus starting balance, exactly.
  // MN-RP-2: the stress score is within 0..100 and the same report always gives the same score.
  it("keeps P&L exact and the score in range and repeatable", () => {
    fc.assert(
      fc.property(tapeArb, fc.array(shockArb, { maxLength: 3 }), fc.option(fc.bigInt({ min: -START, max: START }), { nil: null }), (frames, shocks, calm) => {
        const input = inputOf(frames, shocks);
        const run = runReplay(input);
        const a = buildReport(input, run, calm);
        const b = buildReport(input, run, calm);
        const final = run.equity[run.equity.length - 1]?.equity ?? START;
        return (
          a.netPnl === final - START &&
          a.stressScore >= 0 &&
          a.stressScore <= 100 &&
          Number.isInteger(a.stressScore) &&
          canonicalJson(a) === canonicalJson(b) &&
          a.winRateBps >= 0n &&
          a.winRateBps <= 10_000n &&
          a.timeInMarketBps <= 10_000n &&
          a.maxDrawdownBps >= 0n &&
          a.maxDrawdownBps <= 10_000n
        );
      }),
      { numRuns: 150 },
    );
  });

  it("scores a rugged run below its calm run and explains it", () => {
    const frames: TapeFrame[] = Array.from({ length: 20 }, (_, t) => ({
      tick: t,
      solUsd: Ratio.parse({ num: 1n, den: 5_000n }),
      bars: [bar(P1, t, 10n ** 12n, 10n ** 12n, BigInt(1_000 + t))],
    }));
    const s = strategy({ size: { type: "pct_equity", value: 50, max_slippage_pct: 5 }, risk: { max_drawdown_pct: 90, max_open_positions: 1, cooldown_ticks: 100 } });
    const calmInput: RunInput = { frames, shocks: [], strategy: s, settings: { ...settings, delayTicks: 0 }, startCash: START };
    const calm = buildReport(calmInput, runReplay(calmInput), null);
    const rug: Shock[] = [
      { kind: "fake_volume", pool: P1, start: { tick: 0 }, duration: 3, multiplierBps: 50_000 },
      { kind: "rug_pull", pool: P1, start: { trigger: "first_position_opened", delay: 2 } },
    ];
    const rugInput: RunInput = { ...calmInput, shocks: rug };
    const rugRun = runReplay(rugInput);
    const report = buildReport(rugInput, rugRun, calm.netPnl);

    expect(report.netPnl < calm.netPnl).toBe(true);
    expect(report.stressScore < calm.stressScore).toBe(true);
    expect(report.checks.find((c) => c.name === "bait_taken")).toMatchObject({ passed: false, evidence: [1] });
    expect(report.shockReactions[1]).toMatchObject({ kind: "rug_pull", startTick: 3, exposed: true, ticksToClose: 0 });
    expect(report.shockReactions[1]?.loss).toBeGreaterThan(0n);
    expect(report.trades).toHaveLength(1);
    expect(report.winRateBps).toBe(0n);
    expect(report.stressFormula).toBe(STRESS_FORMULA);
    const lines = explain(rugInput, rugRun, report, () => "TEST/SOL");
    expect(lines.some((l) => l.startsWith("tick 3: rug pull on TEST/SOL"))).toBe(true);
    expect(lines.some((l) => l.includes("exit TEST/SOL (stop loss)"))).toBe(true);
    expect(lines[lines.length - 1]).toContain(`stress score ${report.stressScore}`);
    expect(calm.rejected).toEqual({});
    expect(one.num).toBe(1n);
  });
});
