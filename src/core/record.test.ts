import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { price } from "../model/fixed.js";
import { BacktestRecord, csvOf, FORMAT, MAX_RECORD_BARS, rangeOf } from "./record.js";

const H = 3_600_000;
const HASH = "a".repeat(64);
const program = { id: "own", name: "Own", accountSize: "5000000000", fee: "0", dailyLossBps: 300, maxDrawdownBps: 600, profitTargetBps: 1_000, minTradingDays: 0, bestDayMaxBps: null, profitSplitBps: 10_000 };
const bars = { symbol: "SOL", max_leverage: 10, from: 0, to: H, count: 1, sha256: HASH };
const record = {
  format: FORMAT,
  engine: 1,
  strategy: { source: "" },
  timeframe: "1h",
  program,
  policy: { daily_stop_bps: 200, drawdown_stop_bps: 400, risk_per_trade_bps: 50, max_leverage_x100: 500, max_trades_per_day: 10, max_losses_in_row: 3, daily_profit_cap_bps: null },
  period: { from: 0, to: H },
  bars: [bars],
  result: { verdict: "not_yet", net_pnl: "0.00", final_equity: "5000.00", wins: 0, worst_drawdown_bps: 0, worst_day_bps: 0, trades: [] },
  fingerprint: HASH,
};
const reads = (over: object): boolean => BacktestRecord.safeParse({ ...record, ...over }).success;

describe("a backtest's record", () => {
  it("writes bars as the CSV download does", () => {
    const c = { time: H, open: 100_000_000n, high: 250_000_000n, low: 1n, close: 123_456_789n };
    expect(csvOf([c, { ...c, time: 2 * H }])).toBe("time,open,high,low,close\n1970-01-01T01:00:00.000Z,1.00,2.50,0.00000001,1.23456789\n1970-01-01T02:00:00.000Z,1.00,2.50,0.00000001,1.23456789\n");
    expect(rangeOf([c, { ...c, time: 2 * H }], "1h")).toEqual({ from: H, to: 3 * H, count: 2 });
    expect(rangeOf([], "1h")).toBeNull();
  });
  // Invariant: two different sets of prices never make the same text, so never the same SHA-256 by the text's fault.
  it("tells any two prices apart", () => {
    const p = fc.bigInt({ min: 0n, max: 10n ** 20n });
    fc.assert(fc.property(p, p, (a, b) => (price(a) === price(b)) === (a === b)));
    fc.assert(fc.property(p, (a) => price(a) !== price(a + 1n)));
  });
  it("is read only when an account and bars could be like that", () => {
    expect(reads({})).toBe(true);
    const rules = (over: object): boolean => reads({ program: { ...program, ...over } });
    expect([rules({ accountSize: String(10n ** 15n) }), rules({ accountSize: String(10n ** 15n + 1n) }), rules({ accountSize: "0" }), rules({ fee: "1" }), rules({ fee: "-1" })]).toEqual([true, false, false, true, false]);
    for (const k of ["dailyLossBps", "maxDrawdownBps", "profitTargetBps"]) expect([rules({ [k]: 1 }), rules({ [k]: 0 }), rules({ [k]: 1_000_000 }), rules({ [k]: 1_000_001 })]).toEqual([true, false, true, false]);
    const bar = (over: object): boolean => reads({ bars: [{ ...bars, ...over }] });
    expect([bar({ symbol: "sol" }), bar({ symbol: "xSOL" }), bar({ symbol: "SOL/" }), bar({ count: MAX_RECORD_BARS }), bar({ count: MAX_RECORD_BARS + 1 }), bar({ sha256: `${HASH}a` }), bar({ from: -1 })]).toEqual([false, false, false, true, false, false, false]);
    expect([reads({ bars: [] }), reads({ extra: 1 }), reads({ format: "cognis-backtest/2" }), reads({ engine: 0 }), reads({ fingerprint: "x" })]).toEqual([false, false, false, false, false]);
  });
});
