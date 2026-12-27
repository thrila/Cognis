import { feeOn, floorsOf, sizeEntry, SLIP_BPS, type AccountView, type Policy, type ProgramRules, type VenuePosition } from "./guardrails.js";
import { bpsOf, notional, shift } from "../model/fixed.js";
import { BAR_MS, entryAt, exitAt, planOf, type Candle, type Plan, type Playbook } from "./playbook.js";

// One step of a deployment, SPEC.md "Execution": what to do now, given the account, the closed
// candles and what this deployment remembers. Pure, and the only place a trade is decided: the
// backtester, paper mode and live mode all call it.

export interface OpenTrade {
  /** Null in a state saved before strategies had a universe: the playbook's only market. */
  readonly symbol: string | null;
  /** Close after this many bars. Older rules keep theirs in the playbook. */
  readonly holdBars: number | null;
  readonly side: "long" | "short";
  readonly size: bigint;
  readonly entry: bigint;
  readonly stop: bigint;
  readonly take: bigint | null;
  /** Open time of the bar whose close gave the signal. */
  readonly bar: number;
  readonly balanceBefore: bigint;
  readonly trailBps: number | null;
  /** The last bar whose close the trailing stop has followed. */
  readonly trailedTo: number | null;
}

export interface Memory {
  /** UTC day number the counters below belong to. */
  readonly day: number;
  readonly tradesToday: number;
  readonly lossesInRow: number;
  readonly open: OpenTrade | null;
  /** The last bar an entry was judged on in each market, so one bar gives at most one entry. */
  readonly judged: Readonly<Record<string, number>>;
  /** What the last opening order asked for: its stop and target are set from the price it fills at. */
  readonly asked: Plan | null;
  /** No entry on a bar that opened before this. */
  readonly waitUntil: number;
  /** Set when a guardrail stopped trading for the day. */
  readonly pausedDay: number | null;
  readonly days: readonly number[];
}

/** A bar judged before markets were told apart. No market is called this. */
export const ANY_MARKET = "*";
export const NEW_MEMORY: Memory = { day: -1, tradesToday: 0, lossesInRow: 0, open: null, judged: {}, asked: null, waitUntil: 0, pausedDay: null, days: [] };

export type CloseReason = "stop_loss" | "take_profit" | "max_hold" | "signal" | "daily_stop" | "drawdown_stop" | "target" | "requested";

export type Action =
  | { readonly kind: "hold"; readonly why: string }
  | { readonly kind: "open"; readonly symbol: string; readonly stopBps: number; readonly side: "long" | "short"; readonly size: bigint; readonly stop: bigint; readonly take: bigint | null; readonly risk: bigint; readonly why: string; readonly because: readonly string[] }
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

export interface MarketView {
  readonly symbol: string;
  readonly maxLeverage: number;
  readonly tradable: boolean;
  /** Closed bars, oldest first. */
  readonly closed: readonly Candle[];
  /** Which of them is the newest that has closed, when more follow. The backtest's way of moving on. */
  readonly at?: number;
  readonly price: bigint;
}

export interface StepInput {
  readonly playbook: Playbook;
  readonly rules: ProgramRules;
  readonly policy: Policy;
  /** The universe's markets that could be read, in its order. While a trade is open, its market is enough. */
  readonly markets: readonly MarketView[];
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
export function brackets(p: Pick<Plan, "side" | "stopBps" | "takeBps">, price: bigint): { stop: bigint; take: bigint | null } {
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

const lastOf = (m: MarketView): { index: number; bar: Candle | undefined } => {
  const index = m.at ?? m.closed.length - 1;
  return { index, bar: m.closed[index] };
};
/** The market of the open trade, or null when flat (MN-SF-6: there is at most one). */
export const heldSymbol = (p: Playbook, m: Memory): string | null => (m.open === null ? null : (m.open.symbol ?? p.symbol));

/** Brings the day's counters forward and books a trade that is no longer on the account. */
function settle(i: StepInput, own: VenuePosition | null): { memory: Memory; ended: Step["ended"] } {
  const newest = Math.max(0, ...i.markets.map((m) => lastOf(m).bar?.time ?? 0));
  const done = own === null ? booked(i.memory, i.playbook, i.account.balance, newest, i.now) : null;
  return done === null ? { memory: onDay(i.memory, dayOf(i.now)), ended: null } : { memory: done.memory, ended: { pnl: done.pnl } };
}

/** The open trade with its stop moved up behind the bars that have closed since, never back (MN-SF-8). */
export function trailed(t: OpenTrade, closed: readonly Candle[], index: number): OpenTrade {
  if (t.trailBps === null) return t;
  const long = t.side === "long";
  const seen = t.trailedTo ?? t.bar;
  let { stop } = t;
  for (let k = index; k >= 0; k -= 1) {
    const c = closed[k];
    if (c === undefined || c.time <= seen) break;
    const next = shift(c.close, t.trailBps, !long);
    if (long ? next > stop : next < stop) stop = next;
  }
  const newest = closed[index]?.time ?? seen;
  return newest <= seen ? t : { ...t, stop, trailedTo: newest };
}

export function decide(i: StepInput): Step {
  const { playbook, account, policy, rules } = i;
  const held = heldSymbol(playbook, i.memory);
  const own = account.positions.find((p) => p.symbol === held) ?? null;
  const foreign = account.positions.some((p) => p !== own) || (own !== null && own.side !== i.memory.open?.side);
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

  const barMs = BAR_MS[playbook.timeframe];

  if (own !== null && memory.open !== null) {
    const market = i.markets.find((m) => m.symbol === own.symbol);
    if (market === undefined) return hold(`Waiting for ${own.symbol} prices.`);
    const { price } = market;
    const { index, bar } = lastOf(market);
    const t = trailed(memory.open, market.closed, index);
    const kept: Memory = t === memory.open ? memory : { ...memory, open: t };
    const long = own.side === "long";
    // What closing now would leave, after costs: bank the target rather than ride it.
    const value = notional(own.size, price);
    if (account.equity - feeOn(value) - bpsOf(value, SLIP_BPS) >= f.target) return close("target", `Closing now banks the ${usd(f.target)} target.`);
    if (long ? price <= t.stop : price >= t.stop) return close("stop_loss", t.trailedTo !== null ? "Price reached the trailing stop." : "Price reached the stop loss.");
    if (t.take !== null && (long ? price >= t.take : price <= t.take)) return close("take_profit", "Price reached the take profit.");
    const most = playbook.kind === "rules" ? playbook.maxHoldBars : t.holdBars;
    if (most !== null && bar !== undefined && bar.time - t.bar >= barMs * most) return close("max_hold", `Held for ${String(most)} bars.`);
    if (bar !== undefined && bar.time > t.bar && exitAt(playbook, own.symbol, market.closed, index, t)) return close("signal", "The strategy asked to leave.");
    return step({ kind: "hold", why: "In a trade. The stop has not been reached." }, kept);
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
  const waiting: string[] = [];
  let judged = memory.judged;
  let best: { market: MarketView; plan: Plan; score: number; because: readonly string[] } | null = null;
  for (const symbol of playbook.universe) {
    const market = i.markets.find((m) => m.symbol === symbol);
    const said = (why: string): void => void waiting.push(playbook.universe.length === 1 ? why : `${symbol}: ${why}`);
    if (market === undefined) {
      said("Waiting for prices.");
      continue;
    }
    const { index, bar } = lastOf(market);
    if (!market.tradable) said(`${symbol} is not open for trading.`);
    else if (bar === undefined) said("Waiting for price history.");
    else if (i.now - (bar.time + barMs) > barMs * STALE_BARS) said("Prices are out of date, or the market is shut.");
    else if (bar.time < memory.waitUntil) said("Cooling down after the last trade.");
    else if (bar.time <= (judged[symbol] ?? judged[ANY_MARKET] ?? -1)) said("Waiting for the next bar to close.");
    else {
      judged = { ...judged, [symbol]: bar.time };
      const e = entryAt(playbook, symbol, market.closed, index);
      if (e.plan === null) said(e.why ?? "No entry on the last bar.");
      // The highest score; the universe's own order between equals.
      else if (best === null || e.score > best.score) best = { market, plan: e.plan, score: e.score, because: e.because };
    }
  }
  const seen = judged === memory.judged ? memory : { ...memory, judged };
  if (best === null) return step({ kind: "hold", why: waiting.slice(0, 3).join(" ") }, seen);
  const { market, plan, because } = best;
  // A share of the file's own risk, so it can only be smaller (MN-SF-8).
  const riskBps = Math.max(1, Math.floor((playbook.riskBps * Math.min(100, plan.sizePct)) / 100));
  const s = sizeEntry(account, { stopBps: plan.stopBps, riskBps, leverageX100: playbook.leverageX100 }, rules, policy, market, market.price);
  if (!s.ok) return step({ kind: "hold", why: `Entry skipped: ${s.reason}.` }, seen);
  const b = brackets(plan, market.price);
  return step({ kind: "open", symbol: plan.symbol, side: plan.side, stopBps: plan.stopBps, size: s.size, stop: b.stop, take: b.take, risk: s.risk, because, why: `Entry rules matched${playbook.universe.length === 1 ? "" : ` on ${plan.symbol}`}${because.length === 0 ? "" : `: ${because.join(", ")}`}. Risking ${usd(s.risk)}.` }, { ...seen, asked: plan });
}

/** Remembers an opening order that filled. */
export function opened(m: Memory, playbook: Playbook, fill: { size: bigint; entry: bigint }, bar: number, balanceBefore: bigint, now: number): Memory {
  const plan = m.asked ?? (playbook.kind === "rules" ? planOf(playbook) : null);
  if (plan === null) throw new Error("a fill that nothing asked for");
  const b = brackets(plan, fill.entry);
  const today = dayOf(now);
  // A fill can land just after midnight; it counts towards the day it filled on.
  const fresh = m.day === today;
  return {
    ...m,
    day: today,
    lossesInRow: fresh ? m.lossesInRow : 0,
    tradesToday: fresh ? m.tradesToday + 1 : 1,
    asked: null,
    open: { symbol: plan.symbol, holdBars: plan.holdBars, side: plan.side, size: fill.size, entry: fill.entry, stop: b.stop, take: b.take, bar, balanceBefore, trailBps: plan.trailBps, trailedTo: null },
    days: m.days.includes(today) ? m.days : [...m.days, today],
  };
}
