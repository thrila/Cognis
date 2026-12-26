import { bpsOf } from "../model/fixed.js";
import { decide, NEW_MEMORY, opened, type CloseReason, type Memory } from "./decide.js";
import { floorsOf, type Policy, type ProgramRules } from "./guardrails.js";
import { applyLimits, bestDayShareBps, hasPassed, openPaper, paperClose, paperEquity, paperOpen, rollDay, viewPaper, type PaperAccount } from "./paper.js";
import { BAR_MS, type Candle, MAX_LOOKBACK, type Playbook } from "./playbook.js";

// Backtest a playbook on a program, SPEC.md "Execution". Each bar: stops and targets against
// its high and low, then the program's limits at its worst price, then one `decide` on its
// close. Orders decided on a close fill at the next bar's open. No look-ahead (MN-EX-4).

export interface BacktestTrade {
  readonly side: "long" | "short";
  readonly openedAt: number;
  readonly closedAt: number;
  readonly entry: bigint;
  readonly exit: bigint;
  readonly size: bigint;
  readonly pnl: bigint;
  readonly reason: CloseReason;
}

export interface BacktestResult {
  readonly verdict: "passed" | "breached" | "target_banked" | "no_trades" | "not_yet";
  readonly from: number;
  readonly to: number;
  readonly bars: number;
  readonly netPnl: bigint;
  readonly finalEquity: bigint;
  readonly trades: readonly BacktestTrade[];
  readonly wins: number;
  readonly tradingDays: number;
  /** Deepest equity below the starting balance, bps of it. */
  readonly worstDrawdownBps: number;
  /** Worst equity below a day's start, bps of that start. */
  readonly worstDayBps: number;
  readonly bestDayShareBps: number;
  readonly guardrailPauses: number;
  readonly curve: readonly { readonly at: number; readonly equity: bigint }[];
}

export interface BacktestInput {
  readonly playbook: Playbook;
  readonly rules: ProgramRules;
  readonly policy: Policy;
  readonly market: { readonly maxLeverage: number };
  readonly candles: readonly Candle[];
  /** Trade from this bar on; earlier bars only feed the indicators. */
  readonly from?: number;
}

const CURVE_POINTS = 240;

const bpsBelow = (from: bigint, to: bigint): number => (to >= from || from <= 0n ? 0 : Number(((from - to) * 10_000n + from - 1n) / from));

export function runBacktest(input: BacktestInput): BacktestResult {
  const { playbook, rules, policy, candles } = input;
  const barMs = BAR_MS[playbook.timeframe];
  const start = input.from ?? 0;
  const first = candles[start];
  let account: PaperAccount = openPaper(rules.accountSize, first?.time ?? 0);
  let memory: Memory = NEW_MEMORY;
  const trades: BacktestTrade[] = [];
  const curve: { at: number; equity: bigint }[] = [];
  let openedAt = 0;
  let pauses = 0;
  let worstDrawdownBps = 0;
  let worstDayBps = 0;
  let halted: "passed" | "breached" | "stopped" | null = null;
  let pending: { kind: "open"; size: bigint } | { kind: "close"; reason: CloseReason } | null = null;

  const close = (price: bigint, at: number, reason: CloseReason): void => {
    const p = account.position;
    const r = paperClose(account, price, at);
    if (p === null || r === null || r.fill.pnl === null) return;
    account = r.account;
    trades.push({ side: p.side, openedAt, closedAt: at, entry: p.entry, exit: r.fill.price, size: p.size, pnl: r.fill.pnl, reason });
  };

  for (let i = start; i < candles.length && halted === null; i += 1) {
    const c = candles[i];
    if (c === undefined) break;
    account = rollDay(account, c.time);

    // What the last close decided, at this open.
    if (pending !== null) {
      if (pending.kind === "close") close(c.open, c.time, pending.reason);
      else {
        const before = account.balance;
        const r = paperOpen(account, { symbol: playbook.symbol, side: playbook.side, size: pending.size }, c.open, c.time);
        if (r !== null) {
          account = r.account;
          openedAt = c.time;
          memory = opened(memory, playbook, { size: r.fill.size, entry: r.fill.price }, c.time, before, c.time);
        }
      }
      pending = null;
    }

    // Inside the bar: the stop first, then the target. A bar that opens past the stop fills there.
    const t = memory.open;
    if (account.position !== null && t !== null) {
      const long = account.position.side === "long";
      const stopped = long ? c.low <= t.stop : c.high >= t.stop;
      const took = t.take !== null && (long ? c.high >= t.take : c.low <= t.take);
      const worst = long ? c.low : c.high;
      const gapped = long ? c.open < t.stop : c.open > t.stop;
      const low = stopped ? (gapped ? c.open : t.stop) : worst;
      const equity = paperEquity(account, low);
      worstDrawdownBps = Math.max(worstDrawdownBps, bpsBelow(account.starting, equity));
      worstDayBps = Math.max(worstDayBps, bpsBelow(account.startOfDay, equity));
      account = applyLimits(account, rules, low);
      if (stopped) close(low, c.time, "stop_loss");
      else if (took && t.take !== null) close(t.take, c.time, "take_profit");
    }

    const end = c.time + barMs;
    account = rollDay(account, end - 1);
    account = applyLimits(account, rules, c.close);
    const equity = paperEquity(account, c.close);
    worstDrawdownBps = Math.max(worstDrawdownBps, bpsBelow(account.starting, equity));
    worstDayBps = Math.max(worstDayBps, bpsBelow(account.startOfDay, equity));
    curve.push({ at: end, equity });

    const step = decide({
      playbook,
      rules,
      policy,
      market: { maxLeverage: input.market.maxLeverage, tradable: true },
      closed: candles.slice(Math.max(0, i - MAX_LOOKBACK - 1), i + 1),
      price: c.close,
      account: viewPaper(account, rules, c.close),
      memory,
      now: end - 1 < c.time ? c.time : end - 1,
    });
    memory = step.memory;
    if (step.paused !== null) pauses += 1;
    switch (step.action.kind) {
      case "open":
        pending = { kind: "open", size: step.action.size };
        break;
      case "close":
        pending = { kind: "close", reason: step.action.reason };
        break;
      case "halt":
        halted = step.action.outcome;
        break;
      case "hold":
        break;
    }
  }

  // A trade still open at the end is valued at the last close and closed there.
  const last = candles.at(-1);
  if (account.position !== null && last !== undefined) close(last.close, last.time + barMs - 1, "requested");

  const target = rules.accountSize + bpsOf(rules.accountSize, rules.profitTargetBps);
  const verdict = account.breached ? "breached" : hasPassed(account, rules) ? "passed" : trades.length === 0 ? "no_trades" : account.balance >= target ? "target_banked" : "not_yet";
  const every = Math.max(1, Math.ceil(curve.length / CURVE_POINTS));
  return {
    verdict,
    from: first?.time ?? 0,
    to: last === undefined ? 0 : last.time + barMs,
    bars: candles.length - start,
    netPnl: account.balance - account.starting,
    finalEquity: account.balance,
    trades,
    wins: trades.filter((t) => t.pnl > 0n).length,
    tradingDays: account.days.length,
    worstDrawdownBps,
    worstDayBps,
    bestDayShareBps: bestDayShareBps(account.days),
    guardrailPauses: pauses,
    curve: curve.filter((_, i) => i % every === 0 || i === curve.length - 1),
  };
}

/** Room left at the worst moment, as a share of each program limit: 10_000 is untouched, 0 is a breach. */
export const headroomBps = (r: Pick<BacktestResult, "worstDayBps" | "worstDrawdownBps">, rules: ProgramRules): { daily: number; drawdown: number } => ({
  daily: Math.max(0, 10_000 - Math.floor((r.worstDayBps * 10_000) / rules.dailyLossBps)),
  drawdown: Math.max(0, 10_000 - Math.floor((r.worstDrawdownBps * 10_000) / rules.maxDrawdownBps)),
});

/** Where the stop floor sits on day one, for showing a program beside the user's own guardrails. */
export const openingFloors = (rules: ProgramRules, policy: Policy) => floorsOf({ starting: rules.accountSize, startOfDay: rules.accountSize }, rules, policy);
