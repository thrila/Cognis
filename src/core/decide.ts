import { feeOn, floorsOf, sizeEntry, SLIP_BPS, type AccountView, type Policy, type ProgramRules, type VenuePosition } from "./guardrails.js";
import { bpsOf, notional, shift } from "../model/fixed.js";
import { BAR_MS, entrySignal, exitSignal, type Candle, type Playbook } from "./playbook.js";

// One step of a deployment, SPEC.md "Execution": what to do now, given the account, the closed
// candles and what this deployment remembers. Pure, and the only place a trade is decided: the
// backtester, paper mode and live mode all call it.

export interface OpenTrade {
  readonly side: "long" | "short";
  readonly size: bigint;
  readonly entry: bigint;
  readonly stop: bigint;
  readonly take: bigint | null;
  /** Open time of the bar whose close gave the signal. */
  readonly bar: number;
  readonly balanceBefore: bigint;
}

export interface Memory {
  /** UTC day number the counters below belong to. */
  readonly day: number;
  readonly tradesToday: number;
  readonly lossesInRow: number;
  readonly open: OpenTrade | null;
  /** The last bar an entry was judged on, so one bar gives at most one entry. */
  readonly judgedBar: number;
  /** No entry on a bar that opened before this. */
  readonly waitUntil: number;
  /** Set when a guardrail stopped trading for the day. */
  readonly pausedDay: number | null;
  readonly days: readonly number[];
}

export const NEW_MEMORY: Memory = { day: -1, tradesToday: 0, lossesInRow: 0, open: null, judgedBar: -1, waitUntil: 0, pausedDay: null, days: [] };

export type CloseReason = "stop_loss" | "take_profit" | "max_hold" | "signal" | "daily_stop" | "drawdown_stop" | "target" | "requested";

export type Action =
  | { readonly kind: "hold"; readonly why: string }
  | { readonly kind: "open"; readonly side: "long" | "short"; readonly size: bigint; readonly stop: bigint; readonly take: bigint | null; readonly risk: bigint; readonly why: string }
  | { readonly kind: "close"; readonly reason: CloseReason; readonly size: bigint; readonly why: string }
  | { readonly kind: "halt"; readonly outcome: "passed" | "breached" | "stopped"; readonly why: string };

export interface Step {
  readonly action: Action;
  readonly memory: Memory;
  /** A trade that ended since the last step, seen from the account. */
  readonly ended: { readonly pnl: bigint } | null;
  /** Set on the step a guardrail pauses the day. */
  readonly paused: string | null;
}

export interface StepInput {
  readonly playbook: Playbook;
  readonly rules: ProgramRules;
  readonly policy: Policy;
  readonly market: { readonly maxLeverage: number; readonly tradable: boolean };
  /** Closed bars only, oldest first. */
  readonly closed: readonly Candle[];
  readonly price: bigint;
  readonly account: AccountView;
  readonly memory: Memory;
  readonly now: number;
}

const DAY_MS = 86_400_000;
export const dayOf = (ms: number): number => Math.floor(ms / DAY_MS);

const usd = (micro: bigint): string => {
  const cents = (micro < 0n ? -micro : micro) / 10_000n;
  return `${micro < 0n ? "-" : ""}$${(cents / 100n).toString()}.${(cents % 100n).toString().padStart(2, "0")}`;
};

/** Stop and take-profit prices for an entry at `price`. */
export function brackets(p: Playbook, price: bigint): { stop: bigint; take: bigint | null } {
  const long = p.side === "long";
  return { stop: shift(price, p.stopBps, !long), take: p.takeBps === null ? null : shift(price, p.takeBps, long) };
}

/** Bars older than this many periods mean the feed is stale or the market is shut. */
const STALE_BARS = 3;

const onDay = (m: Memory, today: number): Memory => (m.day === today ? m : { ...m, day: today, tradesToday: 0, lossesInRow: 0 });

/** Books the open trade as closed, from the balance it left behind. */
export function booked(memory: Memory, playbook: Playbook, balance: bigint, lastBar: number, now: number): { memory: Memory; pnl: bigint } | null {
  const today = dayOf(now);
  const m = onDay(memory, today);
  if (m.open === null) return null;
  const pnl = balance - m.open.balanceBefore;
  return {
    pnl,
    memory: {
      ...m,
      open: null,
      lossesInRow: pnl < 0n ? m.lossesInRow + 1 : 0,
      waitUntil: lastBar + BAR_MS[playbook.timeframe] * playbook.cooldownBars,
      days: m.days.includes(today) ? m.days : [...m.days, today],
    },
  };
}

/** Brings the day's counters forward and books a trade that is no longer on the account. */
function settle(i: StepInput, own: VenuePosition | null): { memory: Memory; ended: Step["ended"] } {
  const done = own === null ? booked(i.memory, i.playbook, i.account.balance, i.closed.at(-1)?.time ?? 0, i.now) : null;
  return done === null ? { memory: onDay(i.memory, dayOf(i.now)), ended: null } : { memory: done.memory, ended: { pnl: done.pnl } };
}

export function decide(i: StepInput): Step {
  const { playbook, account, policy, rules } = i;
  const own = account.positions.find((p) => p.symbol === playbook.symbol) ?? null;
  const foreign = account.positions.some((p) => p.symbol !== playbook.symbol) || (own !== null && (i.memory.open === null || own.side !== i.memory.open.side));
  const { memory, ended } = settle(i, own);
  const step = (action: Action, m: Memory = memory, paused: string | null = null): Step => ({ action, memory: m, ended, paused });
  const hold = (why: string): Step => step({ kind: "hold", why });

  if (account.status !== "active") return step({ kind: "halt", outcome: account.status, why: account.status === "passed" ? "The challenge passed." : "The account hit the program's drawdown limit." });
  if (foreign) return step({ kind: "halt", outcome: "stopped", why: "There is a position on this account that Cognis did not open. Close it, or use an account of its own." });

  const today = dayOf(i.now);
  const f = floorsOf(account, rules, policy);
  const close = (reason: CloseReason, why: string, m: Memory = memory, paused: string | null = null): Step =>
    own === null ? step({ kind: "hold", why }, m, paused) : step({ kind: "close", reason, size: own.size, why }, m, paused);

  if (account.equity <= f.drawdown) {
    const why = `Equity ${usd(account.equity)} reached your drawdown stop at ${usd(f.drawdown)}.`;
    return own === null ? step({ kind: "halt", outcome: "stopped", why }) : close("drawdown_stop", why);
  }
  const pause = (why: string): { m: Memory; first: string | null } => ({ m: { ...memory, pausedDay: today }, first: memory.pausedDay === today ? null : why });
  if (account.dailyLocked || account.equity <= f.daily) {
    const why = account.dailyLocked ? "The venue locked the account for the day." : `Equity ${usd(account.equity)} reached today's stop at ${usd(f.daily)}.`;
    const { m, first } = pause(why);
    return close("daily_stop", why, m, first);
  }

  const last = i.closed.length - 1;
  const bar = i.closed[last];

  if (own !== null && memory.open !== null) {
    const t = memory.open;
    const long = own.side === "long";
    // What closing now would leave, after costs: bank the target rather than ride it.
    const value = notional(own.size, i.price);
    if (account.equity - feeOn(value) - bpsOf(value, SLIP_BPS) >= f.target) return close("target", `Closing now banks the ${usd(f.target)} target.`);
    if (long ? i.price <= t.stop : i.price >= t.stop) return close("stop_loss", "Price reached the stop loss.");
    if (t.take !== null && (long ? i.price >= t.take : i.price <= t.take)) return close("take_profit", "Price reached the take profit.");
    if (playbook.maxHoldBars !== null && bar !== undefined && bar.time - t.bar >= BAR_MS[playbook.timeframe] * playbook.maxHoldBars) return close("max_hold", `Held for ${String(playbook.maxHoldBars)} bars.`);
    if (bar !== undefined && bar.time > t.bar && exitSignal(playbook, i.closed, last)) return close("signal", "An exit rule matched.");
    return hold("In a trade. The stop has not been reached.");
  }

  if (account.balance >= f.target) {
    const left = rules.minTradingDays - memory.days.length;
    return step({ kind: "halt", outcome: "passed", why: left > 0 ? `The profit target is banked. The program still needs ${String(left)} more trading day${left === 1 ? "" : "s"}.` : "The profit target is banked." });
  }
  if (memory.pausedDay === today) return hold("Paused until 00:00 UTC.");
  const gain = account.balance - account.startOfDay;
  const stopDay = (why: string): Step => {
    const { m, first } = pause(why);
    return step({ kind: "hold", why }, m, first);
  };
  if (policy.daily_profit_cap_bps !== null && gain >= bpsOf(account.starting, policy.daily_profit_cap_bps)) return stopDay("Today's profit cap is reached, which protects the best-day rule.");
  if (memory.lossesInRow >= policy.max_losses_in_row) return stopDay(`${String(memory.lossesInRow)} losses in a row.`);
  if (memory.tradesToday >= policy.max_trades_per_day) return hold("Today's trade limit is reached.");
  if (!i.market.tradable) return hold(`${playbook.symbol} is not open for trading.`);
  if (bar === undefined) return hold("Waiting for price history.");
  if (i.now - (bar.time + BAR_MS[playbook.timeframe]) > BAR_MS[playbook.timeframe] * STALE_BARS) return hold("Prices are out of date, or the market is shut.");
  if (bar.time < memory.waitUntil) return hold("Cooling down after the last trade.");
  if (bar.time <= memory.judgedBar) return hold("Waiting for the next bar to close.");
  const judged = { ...memory, judgedBar: bar.time };
  if (!entrySignal(playbook, i.closed, last)) return step({ kind: "hold", why: "No entry on the last bar." }, judged);
  const s = sizeEntry(account, playbook, rules, policy, i.market, i.price);
  if (!s.ok) return step({ kind: "hold", why: `Entry skipped: ${s.reason}.` }, judged);
  const b = brackets(playbook, i.price);
  return step({ kind: "open", side: playbook.side, size: s.size, stop: b.stop, take: b.take, risk: s.risk, why: `Entry rules matched. Risking ${usd(s.risk)}.` }, judged);
}

/** Remembers an opening order that filled. */
export function opened(m: Memory, playbook: Playbook, fill: { size: bigint; entry: bigint }, bar: number, balanceBefore: bigint, now: number): Memory {
  const b = brackets(playbook, fill.entry);
  const today = dayOf(now);
  // A fill can land just after midnight; it counts towards the day it filled on.
  const fresh = m.day === today;
  return {
    ...m,
    day: today,
    lossesInRow: fresh ? m.lossesInRow : 0,
    tradesToday: fresh ? m.tradesToday + 1 : 1,
    open: { side: playbook.side, size: fill.size, entry: fill.entry, stop: b.stop, take: b.take, bar, balanceBefore },
    days: m.days.includes(today) ? m.days : [...m.days, today],
  };
}
