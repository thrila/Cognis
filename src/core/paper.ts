import { bpsOf, notional, shift } from "../model/fixed.js";
import { dayOf } from "./decide.js";
import { feeOn, SLIP_BPS, type AccountView, type ProgramRules } from "./guardrails.js";

// The paper broker: one simulated account under a program's rules, SPEC.md "Execution". Fills
// at the given price moved against the trader, with the taker fee. Used by paper deployments
// and, bar by bar, by the backtester.

export interface PaperPosition {
  readonly symbol: string;
  readonly side: "long" | "short";
  readonly size: bigint;
  readonly entry: bigint;
}

export interface PaperAccount {
  readonly starting: bigint;
  readonly balance: bigint;
  readonly startOfDay: bigint;
  readonly day: number;
  readonly position: PaperPosition | null;
  /** Realised profit per UTC day traded, oldest first. */
  readonly days: readonly { readonly day: number; readonly pnl: bigint }[];
  readonly lockedDay: number | null;
  readonly breached: boolean;
}

export const openPaper = (starting: bigint, now: number): PaperAccount => ({ starting, balance: starting, startOfDay: starting, day: dayOf(now), position: null, days: [], lockedDay: null, breached: false });

const unrealised = (p: PaperPosition, mark: bigint): bigint => {
  const move = notional(p.size, mark) - notional(p.size, p.entry);
  return p.side === "long" ? move : -move;
};

export const paperEquity = (a: PaperAccount, mark: bigint): bigint => a.balance + (a.position === null ? 0n : unrealised(a.position, mark));

const book = (a: PaperAccount, day: number, pnl: bigint): PaperAccount["days"] => {
  const at = a.days.findIndex((d) => d.day === day);
  return at === -1 ? [...a.days, { day, pnl }] : a.days.map((d, i) => (i === at ? { day, pnl: d.pnl + pnl } : d));
};

/** Moves the account to `now`: a new day takes a new start-of-day balance. */
export function rollDay(a: PaperAccount, now: number): PaperAccount {
  const day = dayOf(now);
  return day === a.day ? a : { ...a, day, startOfDay: a.balance };
}

/** Applies the program's own limits at this price. */
export function applyLimits(a: PaperAccount, rules: ProgramRules, mark: bigint): PaperAccount {
  const equity = paperEquity(a, mark);
  const breached = a.breached || equity <= a.starting - bpsOf(a.starting, rules.maxDrawdownBps);
  const locked = equity <= a.startOfDay - bpsOf(a.startOfDay, rules.dailyLossBps) ? a.day : a.lockedDay;
  return breached === a.breached && locked === a.lockedDay ? a : { ...a, breached, lockedDay: locked };
}

export interface PaperFill {
  readonly price: bigint;
  readonly size: bigint;
  readonly fee: bigint;
  /** Realised on a close, after both fees; null on an open. */
  readonly pnl: bigint | null;
}

export function paperOpen(a: PaperAccount, o: { symbol: string; side: "long" | "short"; size: bigint }, price: bigint, now: number, slipBps = SLIP_BPS): { account: PaperAccount; fill: PaperFill } | null {
  const at = rollDay(a, now);
  if (at.position !== null || at.breached || at.lockedDay === at.day || o.size <= 0n) return null;
  const filled = shift(price, slipBps, o.side === "long");
  const fee = feeOn(notional(o.size, filled));
  return {
    account: { ...at, balance: at.balance - fee, days: book(at, at.day, -fee), position: { symbol: o.symbol, side: o.side, size: o.size, entry: filled } },
    fill: { price: filled, size: o.size, fee, pnl: null },
  };
}

export function paperClose(a: PaperAccount, price: bigint, now: number): { account: PaperAccount; fill: PaperFill } | null {
  const at = rollDay(a, now);
  const p = at.position;
  if (p === null) return null;
  const filled = shift(price, SLIP_BPS, p.side === "short");
  const fee = feeOn(notional(p.size, filled));
  const gross = unrealised(p, filled);
  const pnl = gross - fee;
  return { account: { ...at, balance: at.balance + pnl, days: book(at, at.day, pnl), position: null }, fill: { price: filled, size: p.size, fee, pnl: pnl - feeOn(notional(p.size, p.entry)) } };
}

/** The best day's share of all profitable days, in bps; 0 with no profitable day. */
export function bestDayShareBps(days: PaperAccount["days"]): number {
  let best = 0n;
  let total = 0n;
  for (const d of days) {
    if (d.pnl <= 0n) continue;
    total += d.pnl;
    if (d.pnl > best) best = d.pnl;
  }
  return total === 0n ? 0 : Number((best * 10_000n) / total);
}

export const hasPassed = (a: PaperAccount, rules: ProgramRules): boolean =>
  !a.breached &&
  a.position === null &&
  a.balance >= a.starting + bpsOf(a.starting, rules.profitTargetBps) &&
  a.days.length >= rules.minTradingDays &&
  (rules.bestDayMaxBps === null || bestDayShareBps(a.days) <= rules.bestDayMaxBps);

export function viewPaper(a: PaperAccount, rules: ProgramRules, mark: bigint): AccountView {
  return {
    starting: a.starting,
    startOfDay: a.startOfDay,
    balance: a.balance,
    equity: paperEquity(a, mark),
    status: a.breached ? "breached" : hasPassed(a, rules) ? "passed" : "active",
    dailyLocked: a.lockedDay === a.day,
    positions: a.position === null ? [] : [{ ...a.position, mark }],
  };
}
