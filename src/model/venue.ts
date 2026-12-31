import { z } from "zod";
import { MICRO_USD, PRICE_SCALE, SIZE_SCALE, toFixed } from "./fixed.js";

// The venue's shapes (SPEC.md "Execution"): what Cognis keeps of a market, a candle, a program
// and an account, and how Garuda's JSON becomes them. Every reply is parsed here before use.

export const TIMEFRAMES = ["5m", "15m", "1h", "4h"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const BAR_MS: Record<Timeframe, number> = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000 };

export interface Candle {
  /** UTC ms at which the bar opened. */
  readonly time: number;
  /** 1e-8 USD. */
  readonly open: bigint;
  readonly high: bigint;
  readonly low: bigint;
  readonly close: bigint;
  /** What traded in the bar, 1e-8 of the market's own unit. Left out when it is not known, which is not the same as none. */
  readonly volume?: bigint;
}

export interface Market {
  readonly symbol: string;
  readonly class: string;
  readonly maxLeverage: number;
  readonly tradable: boolean;
}

export interface ProgramRules {
  readonly id: string;
  readonly name: string;
  /** micro-USD */
  readonly accountSize: bigint;
  readonly fee: bigint;
  readonly dailyLossBps: number;
  readonly maxDrawdownBps: number;
  readonly profitTargetBps: number;
  readonly minTradingDays: number;
  /** Best day's share of all profitable days, or null when the tier has no such rule. */
  readonly bestDayMaxBps: number | null;
  readonly profitSplitBps: number;
}

export interface VenuePosition {
  readonly symbol: string;
  readonly side: "long" | "short";
  /** 1e-6 base units, positive. */
  readonly size: bigint;
  readonly entry: bigint;
  readonly mark: bigint;
}

/** One account as the venue (or the paper broker) reports it. */
export interface AccountView {
  readonly starting: bigint;
  readonly startOfDay: bigint;
  readonly balance: bigint;
  readonly equity: bigint;
  readonly status: "active" | "passed" | "breached";
  readonly dailyLocked: boolean;
  readonly positions: readonly VenuePosition[];
}

export interface VenueAccount extends AccountView {
  readonly id: string;
  readonly mode: "sandbox" | "connected";
  readonly tier: string;
  /** "evaluation" or "funded" on a connected account; null in the sandbox. */
  readonly stage: string | null;
}

const scaled = (scale: bigint) =>
  z.number().transform((v, ctx) => {
    const f = toFixed(v, scale);
    if (f !== null) return f;
    ctx.addIssue({ code: "custom", message: "not a finite number" });
    return z.NEVER;
  });
const Price = scaled(PRICE_SCALE).refine((p) => p > 0n, "a price above 0");
const Usd = scaled(MICRO_USD);
/** A share such as 0.03 as basis points. */
const Share = scaled(10_000n).transform(Number).pipe(z.number().int().min(0).max(10_000));

const RulesWire = z.object({
  common: z.object({ dailyLossPct: Share, maxDrawdownPct: Share, profitTargetPct: Share, minTradingDays: z.number().int().min(0).max(365), bestDayMaxShare: Share, profitSplit: Share }),
  tiers: z.record(z.string(), z.object({ id: z.string().min(1).max(40), name: z.string().min(1).max(60), accountSize: Usd, fee: Usd, payouts: z.boolean() })),
  bestDayMaxShareByTier: z.record(z.string(), Share).default({}),
});

/** The tiers a person can buy, smallest first. The free demo pays nothing out, so it is left out. */
export const GarudaRules = RulesWire.transform((r): ProgramRules[] =>
  Object.values(r.tiers)
    .filter((t) => t.payouts)
    .map((t) => {
      const best = r.bestDayMaxShareByTier[t.id] ?? r.common.bestDayMaxShare;
      return {
        id: t.id,
        name: t.name,
        accountSize: t.accountSize,
        fee: t.fee,
        dailyLossBps: r.common.dailyLossPct,
        maxDrawdownBps: r.common.maxDrawdownPct,
        profitTargetBps: r.common.profitTargetPct,
        minTradingDays: r.common.minTradingDays,
        bestDayMaxBps: best >= 10_000 ? null : best,
        profitSplitBps: r.common.profitSplit,
      };
    })
    .sort((a, b) => (a.accountSize < b.accountSize ? -1 : a.accountSize > b.accountSize ? 1 : 0)),
).refine((t) => t.length > 0 && t.every((p) => p.dailyLossBps > 0 && p.maxDrawdownBps > 0 && p.profitTargetBps > 0 && p.accountSize > 0n), "no program with usable limits");

/**
 * Markets quoted in dollars. A pair such as USDJPY is quoted in yen, and every sum here is in
 * dollars, so it is left out rather than sized wrongly.
 */
export const GarudaMarkets = z
  .object({ markets: z.array(z.object({ symbol: z.string().regex(/^[A-Z0-9]{2,20}$/), class: z.string().max(40), maxLeverage: z.number().min(1).max(1_000), tradable: z.boolean() }).nullable().catch(null)) })
  .transform((r): Market[] => r.markets.filter((m) => m !== null).filter((m) => !(m.symbol.startsWith("USD") && m.symbol.length === 6)));

export const GarudaCandles = z
  .object({ candles: z.array(z.object({ time: z.number().int().positive(), open: Price, high: Price, low: Price, close: Price, volume: scaled(PRICE_SCALE).nullish().catch(null) })) })
  .transform((r): Candle[] => {
    // One bar per time, oldest first; a high or low that misses the body is widened to it.
    const byTime = new Map(r.candles.map((c) => [c.time, c]));
    return [...byTime.values()]
      .sort((a, b) => a.time - b.time)
      .map((c) => {
        const top = c.open > c.close ? c.open : c.close;
        const bottom = c.open < c.close ? c.open : c.close;
        const [high, low] = [c.high > top ? c.high : top, c.low < bottom ? c.low : bottom];
        // Bars from before Phoenix listed a market come from elsewhere with a volume of 0. A price
        // cannot move without a trade, so a bar that moved on 0 is one whose volume is not known.
        const known = c.volume != null && (c.volume > 0n || (c.volume === 0n && high === low));
        return { time: c.time, open: c.open, close: c.close, high, low, ...(known && c.volume != null ? { volume: c.volume } : {}) };
      });
  });

const AccountWire = z
  .object({
    id: z.string().min(1).max(200),
    mode: z.enum(["sandbox", "connected"]),
    tier: z.string().min(1).max(40),
    stage: z.string().max(40).nullish(),
    status: z.string().max(40),
    startingBalance: Usd,
    balance: Usd,
    equity: Usd,
    risk: z.object({ startOfDayBalance: Usd, dailyLocked: z.boolean().default(false) }),
    positions: z.array(z.object({ symbol: z.string().min(1).max(40), side: z.enum(["long", "short"]), size: scaled(SIZE_SCALE), entryPrice: Price, markPrice: Price })),
  })
  .transform((a): VenueAccount => ({
    id: a.id,
    mode: a.mode,
    tier: a.tier,
    stage: a.stage ?? null,
    starting: a.startingBalance,
    startOfDay: a.risk.startOfDayBalance,
    balance: a.balance,
    equity: a.equity,
    // Anything but these two words means no trading: an unknown status is treated as over.
    status: a.status === "active" ? "active" : a.status === "passed" ? "passed" : "breached",
    dailyLocked: a.risk.dailyLocked,
    positions: a.positions.filter((p) => p.size !== 0n).map((p) => ({ symbol: p.symbol, side: p.side, size: p.size < 0n ? -p.size : p.size, entry: p.entryPrice, mark: p.markPrice })),
  }));
export const GarudaAccount = z.object({ account: AccountWire }).transform((r) => r.account);
export const GarudaKey = z.object({ mode: z.enum(["sandbox", "connected", "personal"]), scopes: z.array(z.string()).default([]), accountId: z.string().nullish() });
export const GarudaError = z.object({ error: z.string().max(200).optional(), message: z.string().max(500).optional() });

export interface VenueOrder {
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly size: bigint;
  readonly reduceOnly: boolean;
  readonly stop: bigint | null;
  readonly take: bigint | null;
}


const big = z.string().regex(/^-?\d{1,40}$/).transform(BigInt);
/** Rules as this app stores them: whole numbers as text. */
export const ProgramJson = z.object({
  id: z.string(),
  name: z.string(),
  accountSize: big,
  fee: big,
  dailyLossBps: z.number().int(),
  maxDrawdownBps: z.number().int(),
  profitTargetBps: z.number().int(),
  minTradingDays: z.number().int(),
  bestDayMaxBps: z.number().int().nullable(),
  profitSplitBps: z.number().int(),
});
export const programJson = (r: ProgramRules): string => JSON.stringify(r, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
