import { bpsOf } from "../model/fixed.js";
import { decide, isPast, NEW_MEMORY, opened, signalOf, type CloseReason, type Memory } from "./decide.js";
import { floorsOf, type Policy, type ProgramRules } from "./guardrails.js";
import { applyLimits, bestDayShareBps, hasPassed, openPaper, paperClose, paperEquity, paperOpen, rollDay, viewPaper, type PaperAccount } from "./paper.js";
import { BAR_MS, readsOf, usesOf, type Candle, type Others, type Playbook } from "./playbook.js";
import { step as logged, threadOf } from "./step-log.js";
import type { LogStep } from "../model/steps.js";

// Backtest a playbook on a program, SPEC.md "Execution". Each bar: stops and targets against
// its high and low, then the program's limits at its worst price, then one `decide` on its
// close. Orders decided on a close fill at that market's next open. No look-ahead (MN-EX-4).

export interface BacktestTrade {
  readonly symbol: string;
  readonly side: "long" | "short";
  readonly openedAt: number;
  readonly closedAt: number;
  readonly entry: bigint;
  readonly exit: bigint;
  readonly size: bigint;
  readonly pnl: bigint;
  /** The stop it was sized by, bps from its entry. */
  readonly stopBps: number;
  readonly reason: CloseReason;
  /** The signals that were true when it was asked for. */
  readonly because: readonly string[];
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

/** One market's bars, oldest first. */
export interface Market {
  readonly symbol: string;
  readonly maxLeverage: number;
  readonly candles: readonly Candle[];
}
export interface BacktestInput {
  readonly playbook: Playbook;
  readonly rules: ProgramRules;
  readonly policy: Policy;
  /** Bars for the playbook's universe, and for any other market it reads. */
  readonly markets: readonly Market[];
  /** Trade from this time on; earlier bars only feed the indicators. */
  readonly from?: number;
  /** Keeps every step (SPEC.md "Strategy logs"). It changes nothing that happens. */
  readonly log?: (at: number, step: LogStep) => void;
  /** What a scenario makes of a price an order fills at (SPEC.md "Market scenarios"). */
  readonly fill?: (o: { readonly symbol: string; readonly time: number; readonly buy: boolean; readonly size: bigint; readonly price: bigint }) => bigint;
  /** A market whose prices do not reach the strategy on this bar. */
  readonly silent?: (symbol: string, time: number) => boolean;
  /** How many points of the equity curve to keep. */
  readonly points?: number;
}

/** Every time at which some market has a bar, in order. */
export function timeline(markets: readonly Pick<Market, "candles">[]): readonly number[] {
  const [first, ...rest] = markets;
  if (first === undefined) return [];
  if (rest.length === 0) return first.candles.map((c) => c.time);
  return [...new Set(markets.flatMap((m) => m.candles.map((c) => c.time)))].sort((x, y) => x - y);
}

const CURVE_POINTS = 240;
const NOTHING_CAME: Others = new Map();

const bpsBelow = (from: bigint, to: bigint): number => (to >= from || from <= 0n ? 0 : Number(((from - to) * 10_000n + from - 1n) / from));

interface Cursor {
  readonly market: Market;
  /** The next bar to come. */
  next: number;
}

/** The markets' bars by symbol, one map a list, so a sweep's tests share the lines worked out over it. */
const mapped = new WeakMap<readonly Market[], Others>();
export function othersOf(markets: readonly Market[]): Others {
  const kept = mapped.get(markets) ?? new Map(markets.map((m) => [m.symbol, m.candles]));
  mapped.set(markets, kept);
  return kept;
}

/**
 * A market from the first bar after which every bar's volume is known, and where that is when bars
 * before it had to go. A test then never runs over one without (MN-WL-1).
 */
export function measured<M extends Market>(m: M): { readonly market: M; readonly from: number | null } {
  let last = m.candles.length - 1;
  while (last >= 0 && m.candles[last]?.volume !== undefined) last -= 1;
  const bar = m.candles[last];
  return bar === undefined ? { market: m, from: null } : { market: { ...m, candles: m.candles.slice(last + 1) }, from: m.candles[last + 1]?.time ?? bar.time + 1 };
}

/** The first bar without a volume, for a file that reads it: no test may run over one (MN-WL-1). */
export const unknownVolume = (markets: readonly Market[]): { readonly symbol: string; readonly time: number } | null =>
  markets.flatMap((m) => m.candles.filter((c) => c.volume === undefined).slice(0, 1).map((c) => ({ symbol: m.symbol, time: c.time })))[0] ?? null;

export function runBacktest(input: BacktestInput): BacktestResult {
  const { playbook, rules, policy } = input;
  const missing = usesOf(playbook).volume ? unknownVolume(input.markets) : null;
  if (missing !== null) throw new Error(`no volume is known for ${missing.symbol} at ${new Date(missing.time).toISOString()}`);
  // The ones it trades set the pace; the ones it only reads are beside them.
  const reads = readsOf(playbook);
  const markets = reads.length === 0 ? input.markets : input.markets.filter((m) => playbook.universe.includes(m.symbol));
  const others = othersOf(input.markets);
  const barMs = BAR_MS[playbook.timeframe];
  const all = timeline(markets);
  const begin = input.from ?? -Infinity;
  const times = all.length > 0 && (all[0] ?? 0) >= begin ? all : all.filter((t) => t >= begin);
  const cursors: Cursor[] = playbook.universe.flatMap((symbol) => {
    const market = markets.find((m) => m.symbol === symbol);
    return market === undefined ? [] : [{ market, next: market.candles.findIndex((c) => c.time >= begin) }].filter((c) => c.next >= 0);
  });
  const first = times[0];
  let account: PaperAccount = openPaper(rules.accountSize, first ?? 0);
  let memory: Memory = NEW_MEMORY;
  const trades: BacktestTrade[] = [];
  const curve: { at: number; equity: bigint }[] = [];
  let openedAt = 0;
  /** The bar whose close asked for the open trade. */
  let signalBar = 0;
  let stopBps = 0;
  let because: readonly string[] = [];
  let pauses = 0;
  let worstDrawdownBps = 0;
  let worstDayBps = 0;
  let halted: "passed" | "breached" | "stopped" | null = null;
  let pending: { kind: "open"; symbol: string; side: "long" | "short"; size: bigint; stopBps: number; bar: number; because: readonly string[] } | { kind: "close"; symbol: string; reason: CloseReason } | null = null;
  /** The held market's last close: what the open trade is worth while that market has no bar. */
  let mark = 0n;

  const filled = input.fill ?? ((o) => o.price);
  const { log } = input;
  /** Whether the log already says why the trade is closing: a stop or a target is reached inside a bar, with nothing decided. */
  const close = (asked: bigint, at: number, reason: CloseReason, told = true): void => {
    const p = account.position;
    const price = p === null ? asked : filled({ symbol: p.symbol, time: at, buy: p.side === "short", size: p.size, price: asked });
    const r = paperClose(account, price, at);
    if (p === null || r === null || r.fill.pnl === null) return;
    account = r.account;
    trades.push({ symbol: p.symbol, side: p.side, openedAt, closedAt: at, entry: p.entry, exit: r.fill.price, size: p.size, pnl: r.fill.pnl, stopBps, reason, because });
    if (log !== undefined) {
      const about = { symbol: p.symbol, bar: at, thread: threadOf(p.symbol, signalBar), signals: because };
      if (!told) log(at, logged("decision", "close", reason === "stop_loss" ? "Price reached the stop." : "Price reached the target.", about));
      log(at, logged("fill", "closed", `Closed the ${p.side} (${reason.replaceAll("_", " ")}).`, { ...about, values: { price: Number(r.fill.price) / 1e8, pnl: Number(r.fill.pnl) / 1e6 } }));
    }
  };
  const note = (price: bigint): bigint => {
    const equity = paperEquity(account, price);
    worstDrawdownBps = Math.max(worstDrawdownBps, bpsBelow(account.starting, equity));
    worstDayBps = Math.max(worstDayBps, bpsBelow(account.startOfDay, equity));
    return equity;
  };

  for (const time of times) {
    if (halted !== null) break;
    account = rollDay(account, time);
    // The markets with a bar at this time, and that bar.
    const now = cursors.flatMap((k) => {
      const c = k.market.candles[k.next];
      if (c === undefined || c.time !== time) return [];
      k.next += 1;
      return [{ market: k.market, at: k.next - 1, c }];
    });

    // What an earlier close decided, at its market's next open.
    const due = pending === null ? undefined : now.find((n) => n.market.symbol === pending?.symbol);
    if (pending !== null && due !== undefined) {
      const { c } = due;
      if (pending.kind === "close") close(c.open, time, pending.reason);
      else {
        const before = account.balance;
        const r = paperOpen(account, pending, filled({ symbol: pending.symbol, time, buy: pending.side === "long", size: pending.size, price: c.open }), time);
        if (r !== null) {
          account = r.account;
          openedAt = time;
          stopBps = pending.stopBps;
          because = pending.because;
          signalBar = pending.bar;
          mark = r.fill.price;
          memory = opened(memory, playbook, { size: r.fill.size, entry: r.fill.price }, pending.bar, before, time);
          log?.(time, logged("fill", "opened", `Opened a ${pending.side} on ${pending.symbol}.`, { symbol: pending.symbol, bar: time, thread: threadOf(pending.symbol, pending.bar), signals: because, values: { price: Number(r.fill.price) / 1e8, size: Number(r.fill.size) / 1e6 } }));
        }
      }
      pending = null;
    }

    // A resting order fills at its limit when the bar trades past it (MN-LO-1).
    const { resting } = memory;
    const there = resting === null ? undefined : now.find((n) => n.market.symbol === resting.plan.symbol);
    let justFilled = false;
    if (resting !== null && there !== undefined && account.position === null && time > resting.bar && time < resting.until && isPast(resting, resting.plan.side === "long" ? there.c.low : there.c.high)) {
      const { plan } = resting;
      const before = account.balance;
      const r = paperOpen(account, { symbol: plan.symbol, side: plan.side, size: resting.size }, resting.price, time, 0);
      if (r !== null) {
        account = r.account;
        openedAt = time;
        stopBps = plan.stopBps;
        ({ because } = resting);
        justFilled = true;
        memory = opened({ ...memory, asked: plan, askedFor: because }, playbook, { size: r.fill.size, entry: r.fill.price }, there.market.candles[there.at - 1]?.time ?? time - barMs, before, time);
        signalBar = memory.open === null ? time : signalOf(memory.open);
        log?.(time, logged("fill", "opened", `Opened a ${plan.side} on ${plan.symbol} at its limit.`, { symbol: plan.symbol, bar: time, thread: threadOf(plan.symbol, signalBar), signals: because, values: { price: Number(r.fill.price) / 1e8, size: Number(r.fill.size) / 1e6 } }));
      }
    }

    // Inside the bar: the stop first, then the target. A bar that opens past the stop fills there.
    const t = memory.open;
    const own = now.find((n) => n.market.symbol === account.position?.symbol);
    if (account.position !== null && t !== null && own !== undefined) {
      const { c } = own;
      const long = account.position.side === "long";
      const stopped = long ? c.low <= t.stop : c.high >= t.stop;
      // The bar cannot say whether its best price came before a limit filled (MN-LO-2).
      const took = !justFilled && t.take !== null && (long ? c.high >= t.take : c.low <= t.take);
      const worst = long ? c.low : c.high;
      const gapped = long ? c.open < t.stop : c.open > t.stop;
      const low = stopped ? (gapped ? c.open : t.stop) : worst;
      note(low);
      account = applyLimits(account, rules, low);
      if (stopped) close(low, time, "stop_loss", false);
      else if (took && t.take !== null) close(t.take, time, "take_profit", false);
      mark = c.close;
    }

    const end = time + barMs;
    account = rollDay(account, end - 1);
    account = applyLimits(account, rules, mark);
    curve.push({ at: end, equity: note(mark) });
    // An order waits for its market to open again before anything else is decided.
    if (pending !== null) continue;

    const step = decide({
      playbook,
      rules,
      policy,
      markets: (input.silent === undefined ? now : now.filter((n) => input.silent?.(n.market.symbol, time) !== true)).map((n) => ({ symbol: n.market.symbol, maxLeverage: n.market.maxLeverage, tradable: true, closed: n.market.candles, at: n.at, price: n.c.close })),
      account: viewPaper(account, rules, mark),
      memory,
      now: end - 1,
      // A market that is only read, and is silent now, is one whose bar has not come.
      others: input.silent !== undefined && reads.some((s) => input.silent?.(s, time) === true) ? NOTHING_CAME : others,
      log: log !== undefined,
    });
    memory = step.memory;
    // Its closes are logged above, where they happen; here they are only noticed.
    if (log !== undefined) for (const s of step.log) if (s.kind !== "fill") log(end, s);
    if (step.paused !== null) pauses += 1;
    switch (step.action.kind) {
      case "open":
        // A resting order fills inside a bar, above: never at the next open.
        if (step.action.limit !== undefined) break;
        pending = { kind: "open", symbol: step.action.symbol, side: step.action.side, size: step.action.size, stopBps: step.action.stopBps, because: step.action.because, bar: now.find((n) => n.market.symbol === memory.asked?.symbol)?.c.time ?? time };
        break;
      case "close":
        pending = { kind: "close", symbol: account.position?.symbol ?? "", reason: step.action.reason };
        break;
      case "halt":
        halted = step.action.outcome;
        break;
      case "hold":
        break;
    }
  }

  // A trade still open at the end is valued at the last close and closed there.
  const last = times.at(-1);
  if (account.position !== null && last !== undefined) close(mark, last + barMs - 1, "requested");

  const target = rules.accountSize + bpsOf(rules.accountSize, rules.profitTargetBps);
  const verdict = account.breached ? "breached" : hasPassed(account, rules) ? "passed" : trades.length === 0 ? "no_trades" : account.balance >= target ? "target_banked" : "not_yet";
  const every = Math.max(1, Math.ceil(curve.length / (input.points ?? CURVE_POINTS)));
  return {
    verdict,
    from: first ?? 0,
    to: last === undefined ? 0 : last + barMs,
    bars: times.length,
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
