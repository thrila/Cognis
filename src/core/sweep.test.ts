import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Candle } from "../model/venue.js";
import type { BacktestTrade } from "./backtest.js";
import { defaultPolicy, tighter, type Policy } from "./guardrails.js";
import { TIERS } from "../../test/fake-garuda.js";
import { byRegime, coverage, luckBar, MAP_PARTS, mapOf, mapPart, MAX_TESTS, tOf, variants } from "./sweep.js";

const HOUR = 3_600_000;
const bars = (closes: bigint[]): Candle[] => closes.map((c, i) => ({ time: i * HOUR, open: c, high: c, low: c, close: c }));
const trade = (bar: number, pnl: bigint): BacktestTrade => ({ symbol: "SOL", stopBps: 100, side: "long", openedAt: bar * HOUR, closedAt: bar * HOUR + 1, entry: 1n, exit: 1n, size: 1n, pnl, reason: "take_profit", because: [] });

describe("sweeps", () => {
  it("halve, keep and double the stop and the target", () => {
    expect(variants(2, 4, "long")).toEqual([1, 2, 4].flatMap((stop) => [2, 4, 8].map((take) => ({ stop, take }))));
    expect(variants(2, null, "long")).toEqual(variants(2, 4, "long"));
  });
  // Invariant: every variant is one a playbook may hold, and none is tried twice.
  it("stay inside what a playbook allows", () => {
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 2_000 }), fc.option(fc.integer({ min: 10, max: 10_000 })), fc.constantFrom("long", "short"), (s, t, side) => {
        const v = variants(s / 100, t === null ? null : t / 100, side);
        expect(new Set(v.map((x) => `${String(x.stop)} ${String(x.take)}`)).size).toBe(v.length);
        for (const x of v) {
          expect(x.stop >= 0.1 && x.stop <= 20 && x.take >= 0.1 && x.take <= (side === "short" ? 99 : 100)).toBe(true);
          expect(Math.abs(x.stop * 100 - Math.round(x.stop * 100))).toBeLessThan(1e-6);
        }
      }),
    );
  });
  it("MN-SW-2: the parts of a map are every stop with every target, once, each within a request", () => {
    const parts = Array.from({ length: MAP_PARTS }, (_, n) => mapPart(2, 4, "long", n));
    expect(parts.map((p) => p.length)).toEqual([36, 36, 36, 36]);
    expect(parts.flat().filter((v) => v.stop === 2 && v.take === 4)).toHaveLength(1);
    // A long can aim to double its money; a short cannot gain all of a price.
    expect(Math.max(...variants(10, 100, "long").map((v) => v.take))).toBe(100);
    expect(Math.max(...variants(10, 100, "short").map((v) => v.take))).toBe(99);
    expect(Math.min(...parts.flat().map((v) => v.stop))).toBe(0.71);
    expect(Math.max(...parts.flat().map((v) => v.stop))).toBe(4.76);
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 2_000 }), fc.option(fc.integer({ min: 10, max: 10_000 })), fc.constantFrom("long", "short"), (s, t, side) => {
        const each = Array.from({ length: MAP_PARTS }, (_, n) => mapPart(s / 100, t === null ? null : t / 100, side, n));
        const all = each.flat();
        const stops = new Set(all.map((v) => v.stop));
        const takes = new Set(all.map((v) => v.take));
        expect(new Set(all.map((v) => `${String(v.stop)} ${String(v.take)}`)).size).toBe(all.length);
        expect(all.length).toBe(stops.size * takes.size);
        expect(stops.has(s / 100)).toBe(true);
        const said = mapOf(s / 100, t === null ? null : t / 100, side);
        expect(said).toEqual({ stops: [...stops].sort((a, b) => a - b), takes: [...takes].sort((a, b) => a - b) });
        for (const p of each) expect(p.length).toBeLessThanOrEqual(MAX_TESTS);
        for (const v of all) expect(v.stop >= 0.1 && v.stop <= 20 && v.take >= 0.1 && v.take <= (side === "short" ? 99 : 100)).toBe(true);
      }),
    );
  });
  it("MN-SW-1: the bar rises with the number of tests", () => {
    expect(luckBar(1)).toBe(0);
    expect(luckBar(36)).toBeCloseTo(2.677, 3);
    expect(luckBar(9)).toBeCloseTo(2.096, 3);
    expect(tOf({ trades: 16, wins: 8, expectancy: 1, sharpe: 0.5 })).toBe(2);
  });
  it("place each trade by the ten days before it, and by nothing later", () => {
    // Flat, then +5% exactly, then down 5% of that.
    const c = bars([...Array.from({ length: 250 }, () => 10_000n), 10_500n, 10_500n, 1n]);
    expect(byRegime([trade(250, 5n), trade(251, -2n), trade(252, 3n)], c, "1h")).toEqual([
      { regime: "rising", trades: 2, wins: 1, pnl: 1n },
      { regime: "falling", trades: 0, wins: 0, pnl: 0n },
      { regime: "sideways", trades: 1, wins: 1, pnl: 5n },
    ]);
    const down = bars([...Array.from({ length: 5 }, () => 10_000n), 9_500n, 9_500n]);
    expect(byRegime([trade(6, 1n), trade(0, 1n), trade(5, 1n)], down, "1h").map((r) => r.trades)).toEqual([0, 1, 1]);
    // A rise that began more than ten days ago is over.
    const old = bars([10_000n, ...Array.from({ length: 300 }, () => 20_000n)]);
    expect(byRegime([trade(241, 1n)], old, "1h")[0]?.trades).toBe(1);
    expect(byRegime([trade(242, 1n)], old, "1h")[2]?.trades).toBe(1);
  });
  it("count missing bars", () => {
    const c = bars([1n, 1n, 1n, 1n, 1n]);
    expect(coverage(c, "1h")).toEqual({ from: 0, to: 5 * HOUR, bars: 5, missing: 0 });
    expect(coverage(c.filter((_, i) => i !== 2), "1h")).toEqual({ from: 0, to: 5 * HOUR, bars: 4, missing: 1 });
    expect(coverage([], "1h")).toEqual({ from: 0, to: 0, bars: 0, missing: 0 });
  });
});

describe("MN-GR-1: guardrails on a running deployment", () => {
  const n = (max: number) => fc.option(fc.integer({ min: 1, max }), { nil: undefined });
  const base = defaultPolicy(TIERS[1] ?? { ...TIERS[0], id: "", name: "", accountSize: 1n, fee: 1n, dailyLossBps: 1, maxDrawdownBps: 1, profitTargetBps: 1, minTradingDays: 1, bestDayMaxBps: null, profitSplitBps: 1 });
  it("only ever get tighter", () => {
    const asked = fc.record({ daily_stop_bps: n(9_000), drawdown_stop_bps: n(9_000), risk_per_trade_bps: n(200), max_leverage_x100: n(2_500), max_trades_per_day: n(50), max_losses_in_row: n(20), daily_profit_cap_bps: fc.option(fc.integer({ min: 10, max: 9_000 })) });
    const same = (a: number, b: number | null | undefined): number => (b === null || b === undefined ? a : Math.min(a, b));
    fc.assert(
      fc.property(asked, fc.option(fc.integer({ min: 10, max: 9_000 })), (a, cap) => {
        const now: Policy = { ...base, daily_profit_cap_bps: cap };
        const t = tighter(now, a);
        for (const k of ["daily_stop_bps", "drawdown_stop_bps", "risk_per_trade_bps", "max_leverage_x100", "max_trades_per_day", "max_losses_in_row"] as const) expect(t[k]).toBe(same(now[k], a[k]));
        expect(t.daily_profit_cap_bps).toBe(cap === null ? a.daily_profit_cap_bps : same(cap, a.daily_profit_cap_bps));
      }),
    );
  });
});
