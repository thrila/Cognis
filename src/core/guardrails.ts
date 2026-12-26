import { z } from "zod";
import { bpsOf, divRound, notional, PRICE_SCALE, SIZE_SCALE } from "../model/fixed.js";
import type { AccountView, ProgramRules, VenuePosition } from "../model/venue.js";

// Guardrails, SPEC.md "Execution". A program (a prop firm tier) has limits; a policy is the
// user's own, always tighter (MN-EX-2). Everything here is pure integer arithmetic.

export type { AccountView, ProgramRules, VenuePosition };

/** Costs assumed for each side of a trade: taker fee, and spread plus slippage. */
export const FEE_BPS_X10 = 35n;
export const SLIP_BPS = 5;
/** Both sides' fees and slippage, plus one extra slippage for a stop that fills late. */
export const ROUND_TRIP_COST_BPS = 22n;

export const PolicyInput = z.strictObject({
  daily_stop_bps: z.number().int().min(10).max(9_000),
  drawdown_stop_bps: z.number().int().min(10).max(9_000),
  risk_per_trade_bps: z.number().int().min(1).max(200),
  max_leverage_x100: z.number().int().min(10).max(2_500),
  max_trades_per_day: z.number().int().min(1).max(50),
  max_losses_in_row: z.number().int().min(1).max(20),
  /** Stop for the day once this much is banked, so one day cannot break a best-day rule. */
  daily_profit_cap_bps: z.number().int().min(10).max(9_000).nullable(),
});
export type Policy = z.output<typeof PolicyInput>;

/** The loosest a guardrail may be, as a share of the program's limit. */
const LOOSEST_BPS = 9_000;
const ceiling = (limitBps: number): number => Math.floor((limitBps * LOOSEST_BPS) / 10_000);

/** The largest daily profit that cannot break the best-day rule when the target is just met. */
const bestDayCap = (r: ProgramRules): number | null => (r.bestDayMaxBps === null ? null : Math.floor((r.profitTargetBps * r.bestDayMaxBps) / 10_000));

export function defaultPolicy(r: ProgramRules): Policy {
  const cap = bestDayCap(r);
  return {
    daily_stop_bps: Math.floor((r.dailyLossBps * 2) / 3),
    drawdown_stop_bps: Math.floor((r.maxDrawdownBps * 3) / 4),
    risk_per_trade_bps: 50,
    max_leverage_x100: 300,
    max_trades_per_day: 6,
    max_losses_in_row: 3,
    daily_profit_cap_bps: cap === null ? null : ceiling(cap),
  };
}

export function policyIssues(p: Policy, r: ProgramRules): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const check = (value: number, limit: number, path: string, what: string): void => {
    if (value > limit) out.push({ path, message: `at most ${String(limit)} bps: guardrails stay inside 90% of the program's ${what}` });
  };
  check(p.daily_stop_bps, ceiling(r.dailyLossBps), "daily_stop_bps", "daily loss limit");
  check(p.drawdown_stop_bps, ceiling(r.maxDrawdownBps), "drawdown_stop_bps", "drawdown limit");
  if (p.risk_per_trade_bps > p.daily_stop_bps) out.push({ path: "risk_per_trade_bps", message: "one trade may not risk more than the daily stop" });
  const cap = bestDayCap(r);
  if (cap !== null && (p.daily_profit_cap_bps === null || p.daily_profit_cap_bps > cap))
    out.push({ path: "daily_profit_cap_bps", message: `at most ${String(cap)} bps: this program has a best-day rule` });
  return out;
}

/** The tighter of the two on every guardrail, so a change can never loosen one (MN-GR-1). */
export const tighter = (now: Policy, asked: { readonly [K in keyof Policy]?: Policy[K] | undefined }): Policy => {
  const least = (a: number, b: number | null | undefined): number => (b === null || b === undefined ? a : Math.min(a, b));
  const cap = asked.daily_profit_cap_bps ?? null;
  return {
    daily_stop_bps: least(now.daily_stop_bps, asked.daily_stop_bps),
    drawdown_stop_bps: least(now.drawdown_stop_bps, asked.drawdown_stop_bps),
    risk_per_trade_bps: least(now.risk_per_trade_bps, asked.risk_per_trade_bps),
    max_leverage_x100: least(now.max_leverage_x100, asked.max_leverage_x100),
    max_trades_per_day: least(now.max_trades_per_day, asked.max_trades_per_day),
    max_losses_in_row: least(now.max_losses_in_row, asked.max_losses_in_row),
    daily_profit_cap_bps: now.daily_profit_cap_bps === null ? cap : least(now.daily_profit_cap_bps, cap),
  };
};

export interface Floors {
  /** The program's own limits. */
  readonly programDaily: bigint;
  readonly programDrawdown: bigint;
  /** Where this deployment stops itself, never below the program's. */
  readonly daily: bigint;
  readonly drawdown: bigint;
  readonly target: bigint;
}

export function floorsOf(a: Pick<AccountView, "starting" | "startOfDay">, r: ProgramRules, p: Policy): Floors {
  const below = (from: bigint, bps: number): bigint => from - bpsOf(from, bps);
  return {
    programDaily: below(a.startOfDay, r.dailyLossBps),
    programDrawdown: below(a.starting, r.maxDrawdownBps),
    daily: below(a.startOfDay, Math.min(p.daily_stop_bps, r.dailyLossBps)),
    drawdown: below(a.starting, Math.min(p.drawdown_stop_bps, r.maxDrawdownBps)),
    target: a.starting + bpsOf(a.starting, r.profitTargetBps),
  };
}

const max = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/** What a position of `size` loses if its stop is hit, with costs. Rounded against the trader. */
export const lossAtStop = (size: bigint, price: bigint, stopBps: number): bigint => (notional(size, price) * (BigInt(stopBps) + ROUND_TRIP_COST_BPS)) / 10_000n + 1n;

/** The smallest order worth its costs. */
export const MIN_NOTIONAL = 10_000_000n;

export type Sizing = { ok: true; size: bigint; notional: bigint; risk: bigint; cappedBy: "risk" | "room" | "leverage" } | { ok: false; reason: string };

/**
 * How much to open (MN-EX-1): the smallest of the risk budget, the room left above the
 * deployment's stop floor, and the leverage cap.
 */
export function sizeEntry(a: AccountView, playbook: { readonly stopBps: number; readonly riskBps: number; readonly leverageX100: number }, r: ProgramRules, p: Policy, market: { maxLeverage: number }, price: bigint): Sizing {
  if (price <= 0n) return { ok: false, reason: "no price" };
  const f = floorsOf(a, r, p);
  const room = a.equity - max(f.daily, f.drawdown);
  if (room <= 0n) return { ok: false, reason: "no room left above the stop floor" };
  const budget = bpsOf(a.equity, Math.min(playbook.riskBps, p.risk_per_trade_bps));
  // The micro-dollar kept back covers lossAtStop's rounding.
  const riskable = min(budget, room) - 2n;
  if (riskable <= 0n) return { ok: false, reason: "no room left above the stop floor" };
  const byRisk = (riskable * 10_000n) / (BigInt(playbook.stopBps) + ROUND_TRIP_COST_BPS);
  const leverage = Math.min(playbook.leverageX100, p.max_leverage_x100, Math.floor(market.maxLeverage * 95));
  const byLeverage = (a.equity * BigInt(leverage)) / 100n;
  const value = min(byRisk, byLeverage);
  // Rounded down to the size step, so the order never exceeds any of the three.
  const size = (value * SIZE_SCALE * PRICE_SCALE) / (price * 1_000_000n);
  const actual = notional(size, price);
  if (actual < MIN_NOTIONAL) return { ok: false, reason: "the size the guardrails allow is under $10" };
  return { ok: true, size, notional: actual, risk: lossAtStop(size, price, playbook.stopBps), cappedBy: byLeverage < byRisk ? "leverage" : room < budget ? "room" : "risk" };
}

/** micro-USD fee on one side of a trade. */
export const feeOn = (value: bigint): bigint => divRound(value * FEE_BPS_X10, 100_000n);
