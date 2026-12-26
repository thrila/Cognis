import type { BacktestTrade } from "./backtest.js";
import { lossAtStop } from "./guardrails.js";

// How much of the account to risk per trade, from the trades' own record (SPEC.md "Validation").
// Every trade is scored in R: its result after costs, divided by what its stop would have lost.
// The scores are ratios, not money, so they are floats; the answer is whole basis points and can
// only make a position smaller than the playbook and the guardrails already allow (MN-VAL-3).

export interface Edge {
  readonly trades: number;
  readonly wins: number;
  /** Mean R: what one unit of risk earned per trade, after costs. */
  readonly expectancy: number;
  /** Mean R over its standard deviation, per trade and not annualised. 0 when there is no spread. */
  readonly sharpe: number;
}

export interface Sizing {
  /** `none`: the record lost money. `unproven`: too little evidence. `measured`: sized by Kelly. */
  readonly basis: "none" | "unproven" | "measured";
  /** Full Kelly, bps of equity to risk. For showing only: nobody should trade it. */
  readonly kellyBps: number;
  /** Share of a quarter Kelly the evidence supports, bps. */
  readonly confidenceBps: number;
  readonly riskBps: number;
}

/** Fewer trades than this never size a position by Kelly. */
export const MIN_SIZED_TRADES = 10;
/** What an unproven playbook may risk per trade. */
export const STARTER_RISK_BPS = 10;
/** Kelly assumes the edge is known exactly. It never is, so only a quarter of it is used. */
const KELLY_DIVISOR = 4;

/** Each trade's result in R. */
export const rMultiples = (trades: readonly BacktestTrade[], stopBps: number): number[] => trades.map((t) => Number((t.pnl * 10_000n) / lossAtStop(t.size, t.entry, stopBps)) / 10_000);

const mean = (v: readonly number[]): number => (v.length === 0 ? 0 : v.reduce((a, b) => a + b, 0) / v.length);

export function edgeOf(r: readonly number[]): Edge {
  const m = mean(r);
  const sd = r.length < 2 ? 0 : Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
  return { trades: r.length, wins: r.filter((v) => v > 0).length, expectancy: m, sharpe: sd < 1e-9 ? 0 : m / sd };
}

/**
 * Quarter Kelly, cut again by how sure the record is. Kelly for small bets is E[R] / E[R squared].
 * With t = Sharpe x sqrt(trades), the cut is 1 - 1/t squared: nothing until the average is one
 * standard error above zero, 75% at two, 89% at three.
 */
export function sizeByEdge(r: readonly number[], capBps: number): Sizing {
  const e = edgeOf(r);
  const starter = Math.min(STARTER_RISK_BPS, capBps);
  if (r.length > 0 && e.expectancy <= 0) return { basis: "none", kellyBps: 0, confidenceBps: 0, riskBps: starter };
  const second = mean(r.map((v) => v * v));
  const kellyBps = second === 0 ? 0 : Math.floor((e.expectancy / second) * 10_000);
  const t2 = e.sharpe ** 2 * r.length;
  const confidenceBps = t2 <= 1 ? 0 : Math.floor((1 - 1 / t2) * 10_000);
  if (r.length < MIN_SIZED_TRADES || confidenceBps === 0) return { basis: "unproven", kellyBps, confidenceBps, riskBps: starter };
  const raw = Math.floor((kellyBps * confidenceBps) / (KELLY_DIVISOR * 10_000));
  return { basis: "measured", kellyBps, confidenceBps, riskBps: Math.min(capBps, Math.max(starter, raw)) };
}
