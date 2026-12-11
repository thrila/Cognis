import { canonicalJson, downsample, pctText, usdc, type Report } from "../core/report.js";
import type { RunResult } from "../core/engine.js";

// What agents and the web app see. Amounts are exact micro-USDC strings plus readable text
// (SPEC.md "API output"); floats appear only in chart series.

export const DETAILS = ["summary", "standard", "full"] as const;
export type Detail = (typeof DETAILS)[number];

const MAX_CHART_POINTS = 500;

/** bigints become decimal strings, Maps become objects: safe for JSON.stringify. */
export const jsonSafe = (value: unknown): unknown => JSON.parse(canonicalJson(value));

export function reportView(report: Report, detail: Detail, run: RunResult | null) {
  const summary = {
    stress_score: report.stressScore,
    stress_formula: report.stressFormula,
    net_pnl: usdc(report.netPnl),
    net_pnl_pct: pctText(report.netPnlBps),
    max_drawdown_pct: pctText(report.maxDrawdownBps),
    final_equity: usdc(report.finalEquity),
    trades: report.trades.length,
    win_rate_pct: pctText(report.winRateBps),
    time_in_market_pct: pctText(report.timeInMarketBps),
    fees: { pool: usdc(report.poolFeesPaid), network: usdc(report.networkFeesPaid), slippage: usdc(report.slippagePaid) },
    rejected_orders: report.rejected,
    checks: report.checks.map((c) => ({ name: c.name, passed: c.passed, evidence_ticks: c.evidence })),
    shocks: report.shockReactions.map((s) => ({ kind: s.kind, start_tick: s.startTick, exposed: s.exposed, ticks_to_close: s.ticksToClose, loss: usdc(s.loss) })),
  };
  if (detail === "summary") return { detail, ...summary };
  const standard = {
    ...summary,
    trade_list: report.trades.map((t) => ({ pool: t.pool, open_tick: t.openTick, close_tick: t.closeTick, pnl: usdc(t.pnl) })),
  };
  if (detail === "standard" || run === null) return { detail, ...standard };
  return {
    detail,
    ...standard,
    equity_curve: downsample(run.equity, MAX_CHART_POINTS).map((p) => ({ tick: p.tick, equity_usdc: Number(p.equity) / 1e6, open_positions: p.openPositions })),
    events: jsonSafe(run.events),
    fills: jsonSafe(run.fills),
  };
}

export type ReportView = ReturnType<typeof reportView>;
