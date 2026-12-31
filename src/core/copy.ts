import { z } from "zod";
import { bpsOf, price as priceText, shift, usd } from "../model/fixed.js";
import type { LogStep } from "../model/steps.js";
import type { ProgramRules } from "../model/venue.js";
import { later, type WalletTrade } from "../model/wallet.js";
import { dayOf } from "./decide.js";
import { PaperJson } from "./exec-state.js";
import { floorsOf, PolicyInput, SLIP_BPS, sizeEntry, type Policy } from "./guardrails.js";
import { applyLimits, openPaper, paperClose, paperEquity, paperOpen, rollDay, viewPaper, type PaperAccount } from "./paper.js";
import { step as logged, tidy } from "./step-log.js";

// Copying a wallet's public perpetuals trades on paper, SPEC.md "Wider strategy language". Pure: from
// what the wallet did and what prices are now, the next state. There is no order in here to send
// anywhere: the only fills are the paper account's (MN-WL-4).

export interface Mark {
  readonly price: bigint;
  readonly maxLeverage: number;
  readonly tradable: boolean;
}

const Bps = (min: number, max: number) => z.number().int().min(min).max(max);
export const CopyRules = z.object({
  wallet: z.string(),
  /** Empty: every market Cognis has prices for. */
  markets: z.array(z.string()),
  maxDelayMs: z.number().int().min(5_000).max(600_000),
  maxGapBps: Bps(1, 500),
  stopBps: Bps(10, 2_000),
  takeBps: Bps(10, 10_000).nullable(),
  maxHoldMs: z.number().int().min(60_000).nullable(),
  policy: PolicyInput,
});
export type CopyRules = z.output<typeof CopyRules>;

const Big = z.string().regex(/^-?\d{1,40}$/).transform(BigInt);
const Held = z.object({ symbol: z.string(), book: z.string(), side: z.enum(["long", "short"]), stop: Big, take: Big.nullable(), openedAt: z.number().int(), balanceBefore: Big, theirs: Big, /** The wallet is out, and no price has come to leave at. */ leaving: z.string().nullable() });
const StateJson = z.object({
  account: PaperJson,
  /** The last of the wallet's trades looked at. Null until the first look, which copies nothing. */
  seen: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  held: Held.nullable(),
  tradesToday: z.number().int(),
  lossesInRow: z.number().int(),
  pausedDay: z.number().int().nullable(),
  copied: z.number().int(),
  passed: z.number().int(),
  wins: z.number().int(),
  /** The wallet's trades could not be read at the last look. */
  blind: z.boolean(),
  at: z.number().int(),
  equity: Big,
  why: z.string(),
  recent: z.array(z.object({ symbol: z.string(), side: z.enum(["long", "short"]), entry: Big, exit: Big, pnl: Big, openedAt: z.number().int(), closedAt: z.number().int(), why: z.string() })),
});
export type CopyState = Omit<z.output<typeof StateJson>, "account"> & { readonly account: PaperAccount };
export const encodeCopy = (s: CopyState): string => JSON.stringify(s, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
export const decodeCopy = (json: string): CopyState => StateJson.parse(JSON.parse(json));
export const newCopy = (r: ProgramRules, now: number): CopyState => ({ account: openPaper(r.accountSize, now), seen: null, held: null, tradesToday: 0, lossesInRow: 0, pausedDay: null, copied: 0, passed: 0, wins: 0, blind: false, at: now, equity: r.accountSize, why: "Looking at the wallet for the first time.", recent: [] });

const RECENT = 50;
/** A block's time and ours may differ by this much; anything further ahead is not a time to trust. */
const SKEW_MS = 5_000;
const sideOf = (held: bigint): "long" | "short" | null => (held > 0n ? "long" : held < 0n ? "short" : null);
/** The side a trade opens: from flat, or turning over. Adding to a position opens nothing. */
export const opensOf = (t: WalletTrade): "long" | "short" | null => (sideOf(t.after) === sideOf(t.before) ? null : sideOf(t.after));
/** Compared as whole numbers, so a price a hair past the gap is past it. */
export const tooFar = (price: bigint, theirs: bigint, bps: number): boolean => theirs <= 0n || (price > theirs ? price - theirs : theirs - price) * 10_000n > theirs * BigInt(bps);
const awayPct = (price: bigint, theirs: bigint): number => (Number(price) / Number(theirs) - 1) * 100;

export interface CopyLook {
  /** The wallet's trades since `seen`, oldest first; null when they could not be read. */
  readonly trades: readonly WalletTrade[] | null;
  /** Some trades between `seen` and these could not be read. */
  readonly missed: boolean;
  readonly marks: ReadonlyMap<string, Mark>;
  readonly stopping: boolean;
  readonly now: number;
}
export interface CopyStep {
  readonly state: CopyState;
  readonly log: readonly LogStep[];
  /** Why the run is over, or null while it goes on. */
  readonly end: string | null;
}

/** One look: mind the open trade, then take the wallet's trades in order. */
export function follow(c: CopyRules, r: ProgramRules, was: CopyState, i: CopyLook): CopyStep {
  const { now } = i;
  const log: LogStep[] = [];
  const policy: Policy = c.policy;
  const today = dayOf(now);
  const rolled = was.account.day === today ? was : { ...was, account: rollDay(was.account, now), tradesToday: 0, lossesInRow: 0 };
  let s: CopyState = { ...rolled, at: now };
  const markOf = (symbol: string): bigint | null => i.marks.get(symbol)?.price ?? null;
  const thread = (h: Pick<z.output<typeof Held>, "symbol" | "openedAt">): string => `${h.symbol}@${String(h.openedAt)}`;

  const leave = (why: string): void => {
    const { held } = s;
    if (held === null) return;
    const at = markOf(held.symbol);
    const f = at === null ? null : paperClose(s.account, at, now);
    if (f === null) {
      s = { ...s, held: { ...held, leaving: why } };
      return;
    }
    const pnl = f.fill.pnl ?? 0n;
    const won = pnl > 0n;
    const entry = s.account.position?.entry ?? held.theirs;
    log.push(logged("fill", "closed", why, { symbol: held.symbol, thread: thread(held), signals: ["wallet"], values: tidy({ price: Number(priceText(f.fill.price)), pnl: Number(pnl) / 1e6 }) }));
    s = {
      ...s,
      account: f.account,
      held: null,
      wins: s.wins + (won ? 1 : 0),
      lossesInRow: won ? 0 : s.lossesInRow + 1,
      recent: [{ symbol: held.symbol, side: held.side, entry, exit: f.fill.price, pnl, openedAt: held.openedAt, closedAt: now, why }, ...s.recent].slice(0, RECENT),
    };
  };
  const pause = (why: string): void => {
    if (s.pausedDay !== today) log.push(logged("limit", "paused", why));
    s = { ...s, pausedDay: today };
  };

  // First the open trade: what its own limits say holds whatever the wallet does.
  const mark = s.held === null ? 0n : markOf(s.held.symbol);
  let end: string | null = null;
  if (mark !== null) {
    s = { ...s, account: applyLimits(s.account, r, mark) };
    const floors = floorsOf(s.account, r, policy);
    const equity = paperEquity(s.account, mark);
    const h = s.held;
    if (equity <= floors.drawdown || s.account.breached) {
      end = `Equity $${usd(equity)} reached your drawdown stop at $${usd(floors.drawdown)}.`;
      leave(end);
    } else if (equity <= floors.daily || s.account.lockedDay === today) {
      const why = `Equity $${usd(equity)} reached today's stop at $${usd(floors.daily)}.`;
      pause(why);
      leave(why);
    } else if (h !== null) {
      const long = h.side === "long";
      if (h.leaving !== null) leave(h.leaving);
      else if (i.stopping) leave("Stopped by you.");
      else if (long ? mark <= h.stop : mark >= h.stop) leave("Price reached the stop loss.");
      else if (h.take !== null && (long ? mark >= h.take : mark <= h.take)) leave("Price reached the take profit.");
      else if (c.maxHoldMs !== null && now - h.openedAt >= c.maxHoldMs) leave("Held for as long as you allow.");
    }
  }
  if (i.stopping && s.held !== null) s = { ...s, held: { ...s.held, leaving: "Stopped by you." } };

  /** Why this opening is not copied, or the paper fill that copies it. */
  const enter = (t: WalletTrade, side: "long" | "short", rest: readonly WalletTrade[]): string | null => {
    const m = i.marks.get(t.symbol);
    if (c.markets.length > 0 && !c.markets.includes(t.symbol)) return "that market is not on your list";
    if (rest.some((n) => n.book === t.book && n.symbol === t.symbol && sideOf(n.after) !== side)) return "the wallet had already left it";
    if (s.held !== null) return `the copy is in ${s.held.symbol}`;
    if (t.at > now + SKEW_MS) return "its time is not one to trust";
    if (now - t.at > c.maxDelayMs) return `it was ${String(Math.round((now - t.at) / 1_000))} seconds old`;
    if (m === undefined) return "Cognis has no price for it now";
    if (!m.tradable) return "that market is shut";
    if (s.pausedDay === today) return "paused until 00:00 UTC";
    if (s.tradesToday >= policy.max_trades_per_day) return "today's trade limit is reached";
    if (s.lossesInRow >= policy.max_losses_in_row) return `${String(s.lossesInRow)} losses in a row today`;
    const { account } = s;
    if (policy.daily_profit_cap_bps !== null && account.balance - account.startOfDay >= bpsOf(account.starting, policy.daily_profit_cap_bps)) return "today's profit cap is reached";
    // The gap is measured to the price the copy itself would get, not to the mark (MN-WL-5).
    const fill = shift(m.price, SLIP_BPS, side === "long");
    if (tooFar(fill, t.price, c.maxGapBps)) return `price is ${Math.abs(awayPct(fill, t.price)).toFixed(2)}% away from the wallet's`;
    const size = sizeEntry(viewPaper(account, r, m.price), { stopBps: c.stopBps, riskBps: policy.risk_per_trade_bps, leverageX100: policy.max_leverage_x100 }, r, policy, m, fill);
    if (!size.ok) return size.reason;
    const f = paperOpen(account, { symbol: t.symbol, side, size: size.size }, m.price, now);
    if (f === null) return "the account is locked for today";
    const up = side === "long";
    const held = { symbol: t.symbol, book: t.book, side, stop: shift(f.fill.price, c.stopBps, !up), take: c.takeBps === null ? null : shift(f.fill.price, c.takeBps, up), openedAt: now, balanceBefore: account.balance, theirs: t.price, leaving: null };
    s = { ...s, account: f.account, held, tradesToday: s.tradesToday + 1, copied: s.copied + 1 };
    const about = { symbol: t.symbol, thread: thread(held), signals: ["wallet"] };
    log.push(
      logged("decision", `copy ${side}`, `The wallet went ${side} ${t.symbol} at ${priceText(t.price)}, ${String(Math.max(0, Math.round((now - t.at) / 1_000)))} seconds ago.`, { ...about, values: tidy({ their_price: Number(priceText(t.price)), delay_s: Math.max(0, (now - t.at) / 1_000), gap_pct: awayPct(fill, t.price), risk: Number(size.risk) / 1e6 }) }),
      logged("fill", "opened", `${up ? "Bought" : "Sold"} ${t.symbol} on paper at ${priceText(f.fill.price)}.`, { ...about, values: tidy({ price: Number(priceText(f.fill.price)), size: Number(size.size) / 1e6, stop: Number(priceText(held.stop)) }) }),
    );
    return null;
  };

  if (i.trades === null) {
    if (!s.blind) log.push(logged("note", "wallet not read", "The wallet's trades could not be read. An open trade keeps its stop, and nothing new is copied."));
    s = { ...s, blind: true };
  } else {
    if (s.blind) log.push(logged("note", "wallet read again", "The wallet's trades can be read again."));
    s = { ...s, blind: false };
    if (i.missed) {
      log.push(logged("note", "trades missed", "The wallet traded faster than it could be read, and some of its trades were missed."));
      leave("Some of the wallet's trades were missed, so whether it is still in is not known.");
    }
    const first = was.seen === null;
    const trades = i.trades.filter((t) => was.seen === null || later(t.place, was.seen) > 0);
    for (const [n, t] of trades.entries()) {
      s = { ...s, seen: [...t.place] };
      if (first) continue;
      const h = s.held;
      if (h !== null && h.leaving === null && t.book === h.book && t.symbol === h.symbol && sideOf(t.after) !== h.side) leave("The wallet closed its trade.");
      const side = opensOf(t);
      if (side === null || i.stopping || end !== null) continue;
      const no = enter(t, side, trades.slice(n + 1));
      if (no === null) continue;
      s = { ...s, passed: s.passed + 1 };
      log.push(logged("decision", "not copied", `The wallet went ${side} ${t.symbol}. Not copied: ${no}.`, { symbol: t.symbol, values: tidy({ their_price: Number(priceText(t.price)) }) }));
    }
    if (first && s.seen === null) s = { ...s, seen: [0, 0, 0, 0] };
  }

  const left = s.held;
  const now_ = left === null ? 0n : markOf(left.symbol);
  if (now_ !== null) s = { ...s, equity: paperEquity(s.account, now_) };
  if (left !== null) end = null;
  else if (i.stopping) end = "Stopped by you.";
  // A drawdown stop that had no price to close at ends the run once it has closed.
  else if (end === null && s.equity <= floorsOf(s.account, r, policy).drawdown) end = `Equity $${usd(s.equity)} reached your drawdown stop.`;
  if (end !== null) log.push(logged("limit", "stopped", end));
  const why = end ?? (left !== null ? (left.leaving === null ? `Copying the wallet's ${left.side} in ${left.symbol}.` : `Leaving ${left.symbol}: waiting for its price.`) : s.blind ? "The wallet's trades cannot be read now. Trying again." : s.pausedDay === today ? "Paused until 00:00 UTC." : "Waiting for the wallet to open a trade.");
  return { state: { ...s, why }, log, end };
}
