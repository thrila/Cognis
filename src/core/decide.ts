import { askBook, askFacts, fitsBook, type BookView } from "./book.js";
import { feeOn, floorsOf, lossAtStop, sizeEntry, SLIP_BPS, type AccountView, type Policy, type ProgramRules, type VenuePosition } from "./guardrails.js";
import { bpsOf, notional, shift } from "../model/fixed.js";
import { awaited, BAR_MS, checksAt, entryAt, exitAt, planOf, type Candle, type Entry, type Heard, type Others, type Plan, type Playbook } from "./playbook.js";
import { step as logged, threadOf, tidy } from "./step-log.js";
import type { LogStep } from "../model/steps.js";
import type { Check } from "./script/script.js";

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
  /** The last bar that had closed when it opened: for a market order, the one that gave the signal. */
  readonly bar: number;
  /** The bar that gave the signal, when an order rested between the two. */
  readonly signalBar?: number;
  readonly balanceBefore: bigint;
  readonly trailBps: number | null;
  /** The last bar whose close the trailing stop has followed. */
  readonly trailedTo: number | null;
  /** The signals it was opened on. */
  readonly because: readonly string[];
  /** The last bar the log has followed it to. */
  readonly notedTo: number | null;
}

/** A limit order Cognis is holding until price trades past it (SPEC.md "Limit entries and the order-book check"). */
export interface Resting {
  readonly plan: Plan;
  readonly price: bigint;
  readonly size: bigint;
  /** The bar whose close asked for it. */
  readonly bar: number;
  /** It can fill before this time, not from it on. */
  readonly until: number;
  readonly because: readonly string[];
}
/** The bar that names a trade's thread in the log. */
export const signalOf = (t: Pick<OpenTrade, "bar" | "signalBar">): number => t.signalBar ?? t.bar;

/** Whether price has traded past a limit. A touch is not past it (MN-LO-1). */
export const isPast = (r: Resting, price: bigint): boolean => (r.plan.side === "long" ? price < r.price : price > r.price);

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
  /** The order waiting at a limit. Never beside an open trade (MN-LO-4). */
  readonly resting: Resting | null;
  /** The signals behind that order. */
  readonly askedFor: readonly string[];
  /** The signals that were on when the log last looked, in each market. Decides nothing (MN-LG-1). */
  readonly lit: Readonly<Record<string, readonly string[]>>;
  /** How each market's signals stood at its last closed bar, for the run's page. Decides nothing (MN-WF-1). */
  readonly looks: Readonly<Record<string, { readonly bar: number; readonly checks: readonly Check[] }>>;
  /** When the log last said what it looked at. */
  readonly toldAt: number;
  /** No entry on a bar that opened before this. */
  readonly waitUntil: number;
  /** Set when a guardrail stopped trading for the day. */
  readonly pausedDay: number | null;
  readonly days: readonly number[];
}

/** A bar judged before markets were told apart. No market is called this. */
export const ANY_MARKET = "*";
export const NEW_MEMORY: Memory = { day: -1, tradesToday: 0, lossesInRow: 0, open: null, judged: {}, asked: null, resting: null, askedFor: [], lit: {}, looks: {}, toldAt: 0, waitUntil: 0, pausedDay: null, days: [] };

export type CloseReason = "stop_loss" | "take_profit" | "max_hold" | "signal" | "daily_stop" | "drawdown_stop" | "target" | "requested";

export type Action =
  | { readonly kind: "hold"; readonly why: string }
  | { readonly kind: "open"; readonly symbol: string; readonly stopBps: number; readonly side: "long" | "short"; readonly size: bigint; readonly stop: bigint; readonly take: bigint | null; readonly risk: bigint; readonly why: string; readonly because: readonly string[]; /** Fills at exactly this price: a limit order that was resting. */ readonly limit?: bigint }
  | { readonly kind: "close"; readonly reason: CloseReason; readonly size: bigint; readonly why: string }
  | { readonly kind: "halt"; readonly outcome: "passed" | "breached" | "stopped"; readonly why: string };

export interface Step {
  readonly action: Action;
  readonly memory: Memory;
  /** A trade that ended since the last step, seen from the account. */
  readonly ended: { readonly pnl: bigint } | null;
  /** Set on the step a guardrail pauses the day. */
  readonly paused: string | null;
  /** What the log should keep of this step. Empty unless it was asked for. */
  readonly log: readonly LogStep[];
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
  /** What is waiting to trade. Null when it could not be read; left out only by a test, which has none (MN-LO-6). */
  readonly book?: BookView | null;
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
  /** Closed bars of every market the file reads, for one that reads others while it trades its own. */
  readonly others?: Others;
  /** Keep a log of this step. It changes nothing that is decided (MN-LG-1). */
  readonly log?: boolean;
  /** Keep how each signal stands in each market. It changes nothing that is decided (MN-WF-1). */
  readonly look?: boolean;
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

const money = (micro: bigint): number => Number(micro) / 1e6;

/** What a bar showed: signals that turned on or off since the last look, and the file's notes. */
function heardOn(symbol: string, bar: number, heard: Heard, before: readonly string[], about: { readonly thread: string; readonly values: Readonly<Record<string, number>> }): LogStep[] {
  const at = { symbol, bar, thread: about.thread, signals: heard.signals };
  const turned = (name: string, on: boolean): LogStep => logged("signal", name, `"${name}" turned ${on ? "on" : "off"}.`, { ...at, values: { ...about.values, on: on ? 1 : 0 } });
  return [
    ...heard.signals.filter((n) => !before.includes(n)).map((n) => turned(n, true)),
    ...before.filter((n) => !heard.signals.includes(n)).map((n) => turned(n, false)),
    ...heard.notes.map((n) => logged("note", n.text, n.value === null ? n.text : `${n.text}: ${String(Number(n.value.toPrecision(8)))}`, { ...at, values: n.value === null ? about.values : { ...about.values, value: Number(n.value.toPrecision(8)) } })),
  ];
}
const NO_VALUES = {};
/** At most one line an hour says what was looked at, so short bars do not push trades out of the log (MN-WF-3). */
const TELL_MS = 3_600_000;

/** The looks brought up to each market's last closed bar. The same object when none has closed since. */
function looked(i: StepInput, before: Memory["looks"]): Memory["looks"] {
  let now = before;
  for (const m of i.markets) {
    const { index, bar } = lastOf(m);
    if (bar === undefined || now[m.symbol]?.bar === bar.time || awaited(i.playbook, bar.time, i.others) !== null) continue;
    const checks = checksAt(i.playbook, m.symbol, m.closed, index, i.others);
    if (checks.length > 0) now = { ...now, [m.symbol]: { bar: bar.time, checks } };
  }
  return now;
}
/** Which signals are on in which market, in one line. */
function toldOf(looks: Memory["looks"], universe: readonly string[]): string {
  const on = universe.map((s) => ({ s, names: (looks[s]?.checks ?? []).filter((c) => c.on === true).map((c) => c.name) }));
  const lit = on.filter((m) => m.names.length > 0).map((m) => `${m.s}: ${m.names.join(", ")}`);
  const dark = on.filter((m) => m.names.length === 0).map((m) => m.s);
  return `No trade asked for. ${[...(lit.length === 0 ? [] : [`On now: ${lit.join("; ")}.`]), ...(dark.length === 0 ? [] : [`Nothing on: ${dark.join(", ")}.`])].join(" ")}`;
}
/** Reasons for waiting, each said once with the markets it is true of. */
function grouped(waiting: readonly { readonly symbol: string; readonly why: string }[], universe: number): string {
  const by = new Map<string, string[]>();
  for (const w of waiting) by.set(w.why, [...(by.get(w.why) ?? []), w.symbol]);
  return [...by].map(([why, symbols]) => (symbols.length === universe ? why : `${symbols.join(", ")}: ${why}`)).slice(0, 3).join(" ");
}
const sameNames = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((n, k) => n === b[k]);

export function decide(i: StepInput): Step {
  const { playbook, account, policy, rules } = i;
  const held = heldSymbol(playbook, i.memory);
  const own = account.positions.find((p) => p.symbol === held) ?? null;
  const foreign = account.positions.some((p) => p !== own) || (own !== null && own.side !== i.memory.open?.side);
  const settled = settle(i, own);
  const { ended } = settled;
  const looks = i.look === true && own === null ? looked(i, settled.memory.looks) : settled.memory.looks;
  const memory = looks === settled.memory.looks ? settled.memory : { ...settled.memory, looks };
  const log: LogStep[] = [];
  const say = (make: () => LogStep | LogStep[]): void => {
    if (i.log !== true) return;
    const made = make();
    if (Array.isArray(made)) log.push(...made);
    else log.push(made);
  };
  const was = i.memory.open;
  if (ended !== null) say(() => logged("fill", "closed", "The trade was closed at the venue.", { symbol: held, thread: was === null || held === null ? null : threadOf(held, signalOf(was)), signals: was?.because ?? [], values: { pnl: money(ended.pnl) } }));
  const step = (action: Action, m: Memory = memory, paused: string | null = null): Step => {
    if (paused !== null) say(() => logged("limit", "paused", paused));
    if (action.kind === "halt") say(() => logged("limit", action.outcome, action.why));
    if (action.kind === "close") say(() => logged("decision", "close", action.why, { symbol: held, bar: m.open?.bar ?? null, thread: held === null || m.open === null ? null : threadOf(held, signalOf(m.open)), signals: m.open?.because ?? [], values: { stop: m.open === null ? 0 : Number(m.open.stop) / 1e8 } }));
    return { action, memory: m, ended, paused, log };
  };
  const hold = (why: string): Step => step({ kind: "hold", why });
  /** Holds, and lets go of an order that was resting. */
  const idle = (why: string): Step => step({ kind: "hold", why }, memory.resting === null ? memory : { ...memory, resting: null });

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
  const pause = (why: string): { m: Memory; first: string | null } => ({ m: { ...memory, resting: null, pausedDay: today }, first: memory.pausedDay === today ? null : why });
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
    const moved = trailed(memory.open, market.closed, index);
    const long = own.side === "long";
    // Without another market it reads, the file cannot answer yet; the stop and target below still hold.
    const asked = bar !== undefined && bar.time > moved.bar && awaited(playbook, bar.time, i.others) === null ? exitAt(playbook, own.symbol, market.closed, index, moved, i.others) : null;
    // The log follows the trade once for each bar that closes.
    const fresh = i.log === true && asked !== null && bar !== undefined && bar.time > (moved.notedTo ?? moved.bar);
    const t = fresh ? { ...moved, notedTo: bar.time } : moved;
    const lit = memory.lit[own.symbol] ?? [];
    const kept: Memory = t === memory.open ? memory : { ...memory, open: t, ...(fresh && !sameNames(lit, asked.signals) ? { lit: { ...memory.lit, [own.symbol]: asked.signals } } : {}) };
    if (fresh) {
      const gain = (Number(bar.close) / Number(t.entry) - 1) * (long ? 100 : -100);
      const about = { thread: threadOf(own.symbol, signalOf(t)), values: { profit_pct: Number(gain.toFixed(3)) } };
      say(() => heardOn(own.symbol, bar.time, asked, lit, about));
      if (t.stop !== memory.open.stop) say(() => logged("track", "stop moved", `The stop followed the price to ${String(Number(t.stop) / 1e8)}.`, { symbol: own.symbol, bar: bar.time, thread: about.thread, signals: t.because, values: { ...about.values, stop: Number(t.stop) / 1e8 } }));
    }
    // What closing now would leave, after costs: bank the target rather than ride it.
    const value = notional(own.size, price);
    if (account.equity - feeOn(value) - bpsOf(value, SLIP_BPS) >= f.target) return close("target", `Closing now banks the ${usd(f.target)} target.`, kept);
    if (long ? price <= t.stop : price >= t.stop) return close("stop_loss", t.trailedTo !== null ? "Price reached the trailing stop." : "Price reached the stop loss.", kept);
    if (t.take !== null && (long ? price >= t.take : price <= t.take)) return close("take_profit", "Price reached the take profit.", kept);
    const most = playbook.kind === "rules" ? playbook.maxHoldBars : t.holdBars;
    if (most !== null && bar !== undefined && bar.time - t.bar >= barMs * most) return close("max_hold", `Held for ${String(most)} bars.`, kept);
    if (asked?.leave === true) return close("signal", "The strategy asked to leave.", kept);
    return step({ kind: "hold", why: "In a trade. The stop has not been reached." }, kept);
  }

  if (account.balance >= f.target) {
    const left = rules.minTradingDays - memory.days.length;
    return step({ kind: "halt", outcome: "passed", why: left > 0 ? `The profit target is banked. The program still needs ${String(left)} more trading day${left === 1 ? "" : "s"}.` : "The profit target is banked." });
  }
  if (memory.pausedDay === today) return idle("Paused until 00:00 UTC.");
  const gain = account.balance - account.startOfDay;
  const stopDay = (why: string): Step => {
    const { m, first } = pause(why);
    return step({ kind: "hold", why }, m, first);
  };
  if (policy.daily_profit_cap_bps !== null && gain >= bpsOf(account.starting, policy.daily_profit_cap_bps)) return stopDay("Today's profit cap is reached, which protects the best-day rule.");
  if (memory.lossesInRow >= policy.max_losses_in_row) return stopDay(`${String(memory.lossesInRow)} losses in a row.`);
  if (memory.tradesToday >= policy.max_trades_per_day) return idle("Today's trade limit is reached.");
  const { resting } = memory;
  if (resting !== null) {
    const { plan } = resting;
    const about = { symbol: plan.symbol, bar: resting.bar, thread: threadOf(plan.symbol, resting.bar), signals: resting.because, values: { limit: Number(resting.price) / 1e8 } };
    const market = i.markets.find((m) => m.symbol === plan.symbol);
    const last = market === undefined ? { index: -1, bar: undefined } : lastOf(market);
    const over = i.now >= resting.until || (last.bar !== undefined && last.bar.time + barMs >= resting.until);
    if (!over && market !== undefined && isPast(resting, market.price)) {
      const b = brackets(plan, resting.price);
      return step(
        { kind: "open", symbol: plan.symbol, side: plan.side, stopBps: plan.stopBps, size: resting.size, stop: b.stop, take: b.take, risk: lossAtStop(resting.size, resting.price, plan.stopBps), because: resting.because, limit: resting.price, why: `Price traded past the limit at ${String(Number(resting.price) / 1e8)}.` },
        { ...memory, asked: plan, askedFor: resting.because },
      );
    }
    let gone = over ? "It was not reached in time." : null;
    if (gone === null && market !== undefined && last.bar !== undefined && last.bar.time > resting.bar && awaited(playbook, last.bar.time, i.others) === null) {
      const e = entryAt(playbook, plan.symbol, market.closed, last.index, i.others);
      if (e.plan === null ? e.flat === true : e.plan.side !== plan.side) gone = "The file no longer wants it.";
    }
    if (gone === null) return hold(`A limit order to ${plan.side === "long" ? "buy" : "sell"} ${plan.symbol} waits at ${String(Number(resting.price) / 1e8)}.`);
    const why = gone;
    say(() => logged("order", "limit cancelled", why, about));
  }
  /** An entry with the market asked as it is now, when the file wants that and this run can. A test has no answer (MN-LO-6, MN-WL-2). */
  const checked = (e: Entry, market: MarketView, bar: number): Entry => {
    const { book: now } = market;
    if (e.plan === null || now === undefined || (e.plan.book === undefined && e.plan.facts === undefined)) return e;
    const { plan, signals, notes } = e;
    const about = { symbol: market.symbol, bar, thread: threadOf(market.symbol, bar), signals };
    const no = (why: string): Entry => ({ signals, notes, plan: null, why });
    if (plan.book !== undefined) {
      const answer = askBook(now, plan.side, plan.book);
      say(() => logged("note", "order book", answer.ok ? `The order book leans ${answer.lean.toFixed(2)}.` : answer.why, { ...about, values: tidy({ lean: answer.lean, spread_bps: now?.spreadBps }) }));
      if (!answer.ok) return no(answer.why);
    }
    if (plan.facts !== undefined) {
      const why = askFacts(now, plan.side, plan.facts);
      say(() => logged("note", "live limits", why ?? "The market is inside every limit the file set.", { ...about, values: tidy({ spread_bps: now?.spreadBps, funding_pct: now?.fundingEightHourPct, open_interest: now?.openInterestUsd }) }));
      if (why !== null) return no(why);
    }
    return e;
  };
  const waiting: { symbol: string; why: string }[] = [];
  let { judged, lit } = memory;
  let best: { market: MarketView; plan: Plan; score: number; because: readonly string[]; signals: readonly string[] } | null = null;
  for (const symbol of playbook.universe) {
    const market = i.markets.find((m) => m.symbol === symbol);
    const said = (why: string): void => void waiting.push({ symbol, why });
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
    // Not judged yet: the bar it reads elsewhere may be a moment behind.
    else if (awaited(playbook, bar.time, i.others) !== null) said(`Waiting for ${awaited(playbook, bar.time, i.others) ?? "another market"}'s bar.`);
    else {
      judged = { ...judged, [symbol]: bar.time };
      const e = checked(entryAt(playbook, symbol, market.closed, index, i.others), market, bar.time);
      const before = lit[symbol] ?? [];
      if (i.log === true && (e.signals.length + e.notes.length > 0 || before.length > 0)) {
        const about = { thread: threadOf(symbol, bar.time), values: NO_VALUES };
        say(() => heardOn(symbol, bar.time, e, before, about));
        if (e.plan === null && e.signals.some((n) => !before.includes(n))) say(() => logged("decision", "wait", e.why ?? "The file saw this and did not ask for a trade.", { symbol, bar: bar.time, thread: about.thread, signals: e.signals }));
        if (!sameNames(before, e.signals)) lit = { ...lit, [symbol]: e.signals };
      }
      if (e.plan !== null && best !== null) {
        const [won, lost] = e.score > best.score ? [e, best] : [best, e];
        say(() => logged("decision", "passed over", `${won.plan?.symbol ?? "Another market"} ${lost.plan !== null && lost.score === won.score ? "came first" : "scored higher"}.`, { symbol: lost.plan?.symbol ?? null, bar: bar.time, thread: threadOf(lost.plan?.symbol ?? "", bar.time), signals: lost.signals, values: { score: lost.plan === null ? 0 : lost.score } }));
      }
      if (e.plan === null) said(e.why ?? "No entry on the last bar.");
      // The highest score; the universe's own order between equals.
      else if (best === null || e.score > best.score) best = { market, plan: e.plan, score: e.score, because: e.because, signals: e.signals };
    }
  }
  const seen: Memory = judged === memory.judged && resting === null ? memory : { ...memory, judged, lit, resting: null };
  if (best === null) {
    const due = judged !== memory.judged && Object.keys(looks).length > 0 && i.now - memory.toldAt >= TELL_MS;
    if (due) say(() => logged("decision", "looked", toldOf(looks, playbook.universe), { bar: Math.max(...playbook.universe.map((s) => judged[s] ?? 0)) }));
    return step({ kind: "hold", why: grouped(waiting, playbook.universe.length) }, due ? { ...seen, toldAt: i.now } : seen);
  }
  const { market, plan, because } = best;
  // A share of the file's own risk, so it can only be smaller (MN-SF-8).
  const riskBps = Math.max(1, Math.floor((playbook.riskBps * Math.min(100, plan.sizePct)) / 100));
  // A limit order is sized at its own price, by the same three caps (MN-LO-3).
  const at = plan.limit === undefined ? market.price : shift(lastOf(market).bar?.close ?? market.price, plan.limit.bps, plan.side === "short");
  const s = sizeEntry(account, { stopBps: plan.stopBps, riskBps, leverageX100: playbook.leverageX100 }, rules, policy, market, at);
  const asking = { symbol: plan.symbol, bar: lastOf(market).bar?.time ?? null, thread: threadOf(plan.symbol, lastOf(market).bar?.time ?? 0), signals: because };
  if (!s.ok) {
    say(() => logged("decision", "skip", `Entry skipped: ${s.reason}.`, asking));
    return step({ kind: "hold", why: `Entry skipped: ${s.reason}.` }, seen);
  }
  if (plan.book !== undefined && plan.limit === undefined && market.book != null && !fitsBook(market.book, plan.side, money(s.notional))) {
    const why = "Entry skipped: too little waits near the price for an order of this size.";
    say(() => logged("decision", "skip", why, asking));
    return step({ kind: "hold", why }, seen);
  }
  const b = brackets(plan, at);
  say(() => logged("decision", `open ${plan.side}`, `${because.length === 0 ? "The file asked for a trade" : because.join(", ")}. Risking ${usd(s.risk)} with a stop ${(plan.stopBps / 100).toFixed(2)}% away.`, { ...asking, values: { risk_usd: money(s.risk), stop_pct: plan.stopBps / 100, ...(plan.takeBps === null ? {} : { target_pct: plan.takeBps / 100 }), ...(plan.trailBps === null ? {} : { trail_pct: plan.trailBps / 100 }), score: Number(best.score.toPrecision(8)) } }));
  if (plan.limit !== undefined) {
    const bar = lastOf(market).bar?.time ?? 0;
    const why = `A limit order to ${plan.side === "long" ? "buy" : "sell"} ${plan.symbol} waits at ${String(Number(at) / 1e8)}, for up to ${String(plan.limit.bars)} bars.`;
    say(() => logged("order", "limit placed", why, { ...asking, values: { limit: Number(at) / 1e8, size: Number(s.size) / 1e6 } }));
    return step({ kind: "hold", why }, { ...seen, resting: { plan, price: at, size: s.size, bar, until: bar + barMs * (plan.limit.bars + 1), because } });
  }
  return step({ kind: "open", symbol: plan.symbol, side: plan.side, stopBps: plan.stopBps, size: s.size, stop: b.stop, take: b.take, risk: s.risk, because, why: `Entry rules matched${playbook.universe.length === 1 ? "" : ` on ${plan.symbol}`}${because.length === 0 ? "" : `: ${because.join(", ")}`}. Risking ${usd(s.risk)}.` }, { ...seen, asked: plan, askedFor: because });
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
    resting: null,
    askedFor: [],
    open: { ...(m.resting === null ? {} : { signalBar: m.resting.bar }), symbol: plan.symbol, holdBars: plan.holdBars, side: plan.side, size: fill.size, entry: fill.entry, stop: b.stop, take: b.take, bar, balanceBefore, trailBps: plan.trailBps, trailedTo: null, because: m.askedFor, notedTo: null },
    days: m.days.includes(today) ? m.days : [...m.days, today],
  };
}
