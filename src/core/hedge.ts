import { bpsOf, divRound, notional, PRICE_SCALE, shift, SIZE_SCALE } from "../model/fixed.js";
import { feeOn, floorsOf, SLIP_BPS, type AccountView, type Policy, type ProgramRules } from "./guardrails.js";
import type { Candle } from "../model/venue.js";

// What is held across running strategies, and one paper position that takes some of it back
// (SPEC.md "Hedging"). Dollars are micro-USD integers; a beta is a ratio, kept in whole basis points.

export type Side = "long" | "short";
export interface Holding {
  readonly side: Side;
  readonly value: bigint;
  /** How far it moves for each move of BTC, bps. Null: too few bars to say. */
  readonly betaBps: number | null;
}
export interface Net {
  readonly long: bigint;
  readonly short: bigint;
  /** Longs less shorts. */
  readonly net: bigint;
  /** The BTC position that would move the same. Null when any part of it is not known. */
  readonly btc: bigint | null;
}

const signed = (h: Pick<Holding, "side" | "value">): bigint => (h.side === "long" ? h.value : -h.value);
const abs = (v: bigint): bigint => (v < 0n ? -v : v);
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const moves = (h: Holding): bigint | null => (h.betaBps === null ? null : (signed(h) * BigInt(h.betaBps)) / 10_000n);

export function netOf(all: readonly Holding[]): Net {
  const sum = (side: Side): bigint => all.reduce((s, h) => (h.side === side ? s + h.value : s), 0n);
  const [long, short] = [sum("long"), sum("short")];
  return { long, short, net: long - short, btc: all.reduce<bigint | null>((s, h) => { const m = moves(h); return s === null || m === null ? null : s + m; }, 0n) };
}

const HOUR = 3_600_000;
/** Thirty days of hourly bars, and the fewest hours in common that say anything. */
export const BETA_BARS = 720;
export const MIN_BETA_HOURS = 200;
const MOST_BETA = 100_000;

/** The slope of a market's hourly moves on BTC's, over the hours both have. */
export function betaOf(bars: readonly Candle[], btc: readonly Candle[]): number | null {
  const byHour = (all: readonly Candle[]): Map<number, number> => new Map(all.map((c) => [c.time, Number(c.close)]));
  const [mine, theirs] = [byHour(bars), byHour(btc)];
  const pairs: [number, number][] = [];
  for (const [t, now] of theirs) {
    const [was, y, x] = [theirs.get(t - HOUR), mine.get(t), mine.get(t - HOUR)];
    if (was !== undefined && y !== undefined && x !== undefined && was > 0 && x > 0) pairs.push([now / was - 1, y / x - 1]);
  }
  if (pairs.length < MIN_BETA_HOURS) return null;
  const mean = (k: 0 | 1): number => pairs.reduce((s, p) => s + p[k], 0) / pairs.length;
  const [mx, my] = [mean(0), mean(1)];
  const spread = pairs.reduce((s, [x]) => s + (x - mx) ** 2, 0);
  if (spread / pairs.length < 1e-14) return null;
  const slope = pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / spread;
  return Math.max(-MOST_BETA, Math.min(MOST_BETA, Math.round(slope * 10_000)));
}

/** Whether a hedge on this side, however small, would add to the BTC move instead of taking from it. */
const wrongWay = (net: Net, side: Side, betaBps: number | null): boolean => net.btc !== null && betaBps !== null && betaBps !== 0 && (net.btc === 0n || ((side === "long") === betaBps > 0) === net.btc > 0n);
const WRONG_WAY = "it would make you move more with BTC, not less";

/** Why this hedge may not be added, or null. It may never pass flat, in dollars or against BTC (MN-HG-2). */
export function refusal(net: Net, h: Holding): string | null {
  if (net.net === 0n) return "what you hold already cancels out";
  if (h.value <= 0n) return "there is nothing to hedge";
  if ((net.net > 0n) !== (h.side === "short")) return "that would add to what you hold, not take from it";
  if (h.value > abs(net.net)) return "that is more than you hold, so it would turn you to the other side";
  if (wrongWay(net, h.side, h.betaBps)) return WRONG_WAY;
  return net.btc !== null && abs(moves(h) ?? 0n) > abs(net.btc) ? "it would turn you to the other side against BTC" : null;
}

/** A run whose trade the hedge covers, and what its guardrails have left. */
export interface Covered {
  readonly value: bigint;
  readonly equity: bigint;
  /** Equity above the nearer of its two stops. */
  readonly room: bigint;
  /** The most it may hold at its leverage limit. */
  readonly holdable: bigint;
}
export const coveredOf = (value: bigint, a: Pick<AccountView, "starting" | "startOfDay" | "equity">, r: ProgramRules, p: Policy): Covered => {
  const f = floorsOf(a, r, p);
  return { value, equity: a.equity, room: a.equity - most(f.daily, f.drawdown), holdable: most(0n, (a.equity * BigInt(p.max_leverage_x100)) / 100n) };
};

/** Each run's part of the hedge, by what it holds, bps. They add up to the whole. */
export function sharesOf(covers: readonly Pick<Covered, "value">[]): number[] {
  const total = covers.reduce((s, c) => s + c.value, 0n);
  if (total <= 0n) return covers.map(() => 0);
  const out = covers.map((c) => Number((c.value * 10_000n) / total));
  return out.map((s, i) => (i === 0 ? s + 10_000 - out.reduce((a, b) => a + b, 0) : s));
}

/** The largest hedge every covered run's leverage limit has space for, and the loss their stops have room for (MN-HG-3). */
export function limitsOf(covers: readonly Covered[]): { readonly value: bigint; readonly loss: bigint } {
  const shares = sharesOf(covers);
  const over = (of: (c: Covered) => bigint): bigint =>
    covers.reduce<bigint | null>((m, c, i) => {
      const share = BigInt(shares[i] ?? 0);
      if (share === 0n) return m;
      const at = (most(0n, of(c)) * 10_000n) / share;
      return m === null ? at : least(m, at);
    }, null) ?? 0n;
  return { value: over((c) => c.holdable - c.value), loss: over((c) => c.room) };
}

export interface Plan {
  readonly side: Side;
  readonly size: bigint;
  readonly value: bigint;
  /** What kept it smaller than asked. */
  readonly heldBy: "leverage" | "btc" | null;
}
export const MIN_HEDGE = 10_000_000n;

/** The hedge that takes the net to `keepBps` of itself, or as near as the rules let it. */
export function planHedge(net: Net, betaBps: number | null, keepBps: number, price: bigint, mostValue: bigint): Plan | { readonly refused: string } {
  const side: Side = net.net > 0n ? "short" : "long";
  const asked = bpsOf(abs(net.net), 10_000 - keepBps);
  if (net.net === 0n) return { refused: "what you hold already cancels out" };
  if (price <= 0n) return { refused: "there is no price for it now" };
  if (wrongWay(net, side, betaBps)) return { refused: WRONG_WAY };
  const byBtc = net.btc === null || betaBps === null || betaBps === 0 ? asked : (abs(net.btc) * 10_000n) / BigInt(Math.abs(betaBps));
  const value = least(asked, least(byBtc, mostValue));
  // Rounded down to the size step, so it never passes any of the three.
  const size = (value * SIZE_SCALE * PRICE_SCALE) / (price * 1_000_000n);
  const actual = notional(size, price);
  if (actual < MIN_HEDGE) return { refused: mostValue < MIN_HEDGE ? "your leverage limit leaves no space for it" : "it would be under $10" };
  return { side, size, value: actual, heldBy: value === asked ? null : value === mostValue ? "leverage" : "btc" };
}

/** An open hedge, as kept. */
export interface HedgeState {
  readonly side: Side;
  readonly size: bigint;
  readonly entry: bigint;
  readonly feeOpen: bigint;
  /** Paid so far; below zero when it was paid to the hedge. */
  readonly funding: bigint;
  readonly fundedAt: number;
  readonly lossLimit: bigint;
}

/** What funding costs a position of this value over `ms`, at a rate in 1e-8 percent per eight hours. A positive rate: longs pay. */
export const fundingFor = (side: Side, value: bigint, rate: bigint, ms: number): bigint => divRound((side === "long" ? 1n : -1n) * value * rate * BigInt(ms), 10_000_000_000n * 28_800_000n);

export const hedgePnl = (h: HedgeState, mark: bigint): bigint => {
  const move = notional(h.size, mark) - notional(h.size, h.entry);
  return (h.side === "long" ? move : -move) - h.feeOpen - h.funding;
};

export const openHedge = (side: Side, size: bigint, mark: bigint, lossLimit: bigint, now: number): HedgeState => {
  const entry = shift(mark, SLIP_BPS, side === "long");
  return { side, size, entry, feeOpen: feeOn(notional(size, entry)), funding: 0n, fundedAt: now, lossLimit };
};

/** Funding up to now. Without a rate nothing is counted yet, and the time still owed is kept (MN-HG-4). */
export const accrue = (h: HedgeState, mark: bigint, rate: bigint | null, now: number): HedgeState =>
  rate === null || now <= h.fundedAt ? h : { ...h, funding: h.funding + fundingFor(h.side, notional(h.size, mark), rate, now - h.fundedAt), fundedAt: now };

/** The result of closing now: at a worse price, and with the fee of leaving. */
export const closeHedge = (h: HedgeState, mark: bigint): { readonly exit: bigint; readonly pnl: bigint } => {
  const exit = shift(mark, SLIP_BPS, h.side === "short");
  return { exit, pnl: hedgePnl(h, exit) - feeOn(notional(h.size, exit)) };
};
export const atLimit = (h: HedgeState, mark: bigint): boolean => closeHedge(h, mark).pnl <= -h.lossLimit;

/** One run's part in a hedge, open or closed. */
export interface Carried {
  readonly shareBps: number;
  readonly pnl: bigint;
  /** What it holds now; 0 once closed. */
  readonly value: bigint;
  /** It closed on an earlier UTC day. */
  readonly before: boolean;
}

/**
 * The account and guardrails a covered run is held to: its part of every hedge's loss comes off, and its
 * part of an open one takes up leverage. A hedge's gain is never counted, so nothing loosens (MN-HG-3).
 */
export function carrying(a: AccountView, p: Policy, hedges: readonly Carried[]): { readonly account: AccountView; readonly policy: Policy } {
  const part = (v: bigint, bps: number): bigint => (v <= 0n ? 0n : (v * BigInt(bps) + 9_999n) / 10_000n);
  const lost = (some: readonly Carried[]): bigint => some.reduce((s, h) => s + part(-h.pnl, h.shareBps), 0n);
  const [all, before] = [lost(hedges), lost(hedges.filter((h) => h.before))];
  const held = hedges.reduce((s, h) => s + part(h.value, h.shareBps), 0n);
  const account = { ...a, equity: a.equity - all, startOfDay: a.startOfDay - before, balance: a.balance - before };
  const used = held === 0n || account.equity <= 0n ? 0 : Number((held * 100n + account.equity - 1n) / account.equity);
  return { account, policy: used === 0 ? p : { ...p, max_leverage_x100: Math.max(0, p.max_leverage_x100 - used) } };
}
