import { z } from "zod";
import { later, type Place, type WalletTrade } from "../model/wallet.js";
import { divRound, PRICE_SCALE } from "../model/fixed.js";
import { BAR_MS, GarudaCandles, type Candle, type Market, type ProgramRules, type Timeframe } from "../model/venue.js";
import { VENUE_TIMEOUT_MS, VenueError, type Venue, type VenueFetch } from "./garuda.js";

// Phoenix's public market data (https://docs.phoenix.trade/api): the exchange Garuda's prices come
// from. Read only: nothing here can place an order. Its closing prices are Garuda's own; an
// opening price differs now and then by a few basis points (SPEC.md "Phoenix").

const BASE = "https://perp-api.phoenix.trade";
/** Phoenix gives up to 10,000 bars at once; asking for fewer keeps a reply quick to read. */
export const PHOENIX_MAX_BARS = 5_000;

export interface Asset {
  readonly symbol: string;
  readonly name: string;
  readonly class: string;
  readonly maxLeverage: number;
  readonly open: boolean;
  /** Phoenix's own picture of it, or null. */
  readonly logo: string | null;
}

/** A market's price now, and what the last day did to it. */
export interface Price {
  readonly symbol: string;
  readonly usd: number;
  /** Null when Phoenix has no price from a day ago. */
  readonly change24hPct: number | null;
  readonly dayVolumeUsd: number;
}

const Listed = z.object({
  symbol: z.string().regex(/^[A-Za-z0-9]{1,20}$/),
  marketStatus: z.string(),
  leverageTiers: z.array(z.object({ maxLeverage: z.number().min(1).max(1_000) })).min(1),
  metadata: z.object({ name: z.string().max(120).nullish(), assetClass: z.string().max(40).nullish(), logoUri: z.string().nullish() }).nullish(),
});
const Bars = z.object({ bars: z.array(z.looseObject({ time: z.number() })).max(10_000) });
const LOGO = /^https:\/\/phoenixcdn\.trade\/logos\/[\w./-]+\.(svg|png|webp)$/;

/** What is waiting to trade near the middle, in dollars, and how one-sided it is. */
export interface Depth {
  readonly symbol: string;
  readonly mid: number;
  readonly spreadBps: number;
  /** Within so many basis points of the middle: -1 is all sellers, 1 all buyers, null when nothing is there. */
  readonly bands: readonly { readonly bps: number; readonly bidUsd: number; readonly askUsd: number; readonly imbalance: number | null }[];
  readonly openInterestUsd: number;
  readonly fundingEightHourPct: number;
  readonly dayVolumeUsd: number;
}
export const BANDS = [10, 25, 50, 100] as const;
const Side = z.array(z.tuple([z.number().positive(), z.number().min(0)]).rest(z.unknown())).max(5_000);
const Book = z.object({ bids: Side, asks: Side });
const Stats = z.object({ mark_price: z.number().positive(), open_interest: z.number().min(0), day_volume_usd: z.number().min(0), eight_hour_funding_rate: z.number() });

const Now = z.object({ symbol: z.string(), mark_price: z.number().positive(), prev_day_mark_price: z.number().positive().nullish().catch(null), day_volume_usd: z.number().min(0).catch(0) });

/** Division rounds a price that is exactly on the edge to either side; this counts both. */
const EDGE = 1e-6;

/** Sums a book by distance from its middle. Null when one side is empty or the two cross. */
export function depthOf(book: z.output<typeof Book>): Pick<Depth, "mid" | "spreadBps" | "bands"> | null {
  const bid = book.bids.reduce((m, [p]) => Math.max(m, p), 0);
  const ask = book.asks.reduce((m, [p]) => Math.min(m, p), Infinity);
  if (bid === 0 || ask === Infinity || bid >= ask) return null;
  const mid = (bid + ask) / 2;
  const within = (side: z.output<typeof Side>, bps: number): number => side.reduce((sum, [p, size]) => (Math.abs(p / mid - 1) * 10_000 <= bps + EDGE ? sum + p * size : sum), 0);
  return {
    mid,
    spreadBps: ((ask - bid) / mid) * 10_000,
    bands: BANDS.map((bps) => {
      const [bidUsd, askUsd] = [within(book.bids, bps), within(book.asks, bps)];
      return { bps, bidUsd, askUsd, imbalance: bidUsd + askUsd === 0 ? null : (bidUsd - askUsd) / (bidUsd + askUsd) };
    }),
  };
}

export interface Phoenix {
  depth(symbol: string): Promise<Depth>;
  assets(): Promise<Asset[]>;
  /** Every market's price in one request. */
  prices(): Promise<Price[]>;
  candles(symbol: string, timeframe: Timeframe, from: number, to: number): Promise<Candle[]>;
  /**
   * What a wallet has traded since `seen`, oldest first. `missed`: there was more than could be read.
   * With nothing seen yet, only its newest trade, to start from.
   */
  walletTrades(wallet: string, seen: Place | null): Promise<{ trades: WalletTrade[]; missed: boolean }>;
}

const Decimal = z.string().regex(/^-?\d{1,20}(\.\d{1,18})?$/);
/** The same scale for every amount, with room for each digit sent, so equal means equal. */
const exact = (d: string): bigint => {
  const [whole = "", frac = ""] = d.split(".");
  return BigInt(`${whole}${frac.padEnd(18, "0")}`);
};
const Count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** One fill of a wallet's, as Phoenix's published schema has it (docs.phoenix.trade, 2026-12-31). */
const Fill = z
  .object({ traderPdaIndex: Count, subaccountIndex: Count, marketSymbol: z.string().min(1).max(20), timestamp: z.string(), slot: Count, slotIndex: Count, instructionIndex: Count, eventIndex: Count, baseLotsBefore: Decimal, baseLotsAfter: Decimal, baseLotsDelta: Decimal, price: Decimal })
  .transform((f, ctx): WalletTrade => {
    const [before, after, delta] = [exact(f.baseLotsBefore), exact(f.baseLotsAfter), exact(f.baseLotsDelta)];
    const at = Date.parse(f.timestamp);
    const price = divRound(exact(f.price) * PRICE_SCALE, 10n ** 18n);
    // Which side it was on is read from these three, so they must agree; a trade is never guessed at.
    if (before + delta !== after || !Number.isSafeInteger(at) || price <= 0n) ctx.addIssue({ code: "custom", message: "a fill that does not add up" });
    return { place: [f.slot, f.slotIndex, f.instructionIndex, f.eventIndex], at, symbol: f.marketSymbol, book: `${String(f.traderPdaIndex)}/${String(f.subaccountIndex)}`, before, after, price };
  });
const Fills = z.object({ data: z.array(Fill).max(1_000), hasMore: z.boolean(), nextCursor: z.string().max(2_000).nullish() });
const FILLS = 100;
const FILL_PAGES = 3;

export function newPhoenix(fetchFn: VenueFetch, timeoutMs = VENUE_TIMEOUT_MS): Phoenix {
  const read = async (path: string): Promise<unknown> => {
    const res = await fetchFn(`${BASE}${path}`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
    if (res.status !== 200) throw new VenueError(res.status, `Phoenix answered ${String(res.status)}`);
    try {
      const json: unknown = JSON.parse(await res.text());
      return json;
    } catch {
      throw new VenueError(502, "Phoenix's reply could not be read");
    }
  };
  return {
    assets: async () => {
      const rows = z.array(z.unknown()).safeParse(await read("/v1/view/exchange/markets"));
      if (!rows.success) throw new VenueError(502, "Phoenix's markets were not in the expected shape");
      // One odd market must not cost the rest.
      return rows.data.flatMap((r) => {
        const m = Listed.safeParse(r);
        if (!m.success) return [];
        const { symbol, marketStatus, leverageTiers, metadata } = m.data;
        const logo = metadata?.logoUri ?? "";
        return [{ symbol, name: metadata?.name ?? symbol, class: metadata?.assetClass ?? "other", maxLeverage: Math.max(...leverageTiers.map((t) => t.maxLeverage)), open: marketStatus === "active", logo: LOGO.test(logo) ? logo : null }];
      });
    },
    prices: async () => {
      const all = z.object({ markets: z.array(z.unknown()) }).safeParse(await read("/v1/markets/stats/latest"));
      if (!all.success) throw new VenueError(502, "Phoenix's prices were not in the expected shape");
      return all.data.markets.flatMap((r) => {
        const m = Now.safeParse(r);
        if (!m.success) return [];
        const { symbol, mark_price: usd, prev_day_mark_price: before, day_volume_usd: dayVolumeUsd } = m.data;
        const pct = before == null ? null : (usd / before - 1) * 100;
        return [{ symbol, usd, change24hPct: pct !== null && Number.isFinite(pct) ? pct : null, dayVolumeUsd }];
      });
    },
    depth: async (symbol) => {
      const at = encodeURIComponent(symbol);
      const [b, s] = await Promise.all([read(`/v1/view/orderbook/${at}`), read(`/v1/market/${at}/stats/latest`)]);
      const [book, stats] = [Book.safeParse(b), Stats.safeParse(s)];
      const near = book.success ? depthOf(book.data) : null;
      if (near === null || !stats.success) throw new VenueError(502, "Phoenix's order book was empty or not in the expected shape");
      const { mark_price, open_interest, day_volume_usd, eight_hour_funding_rate } = stats.data;
      return { symbol, ...near, openInterestUsd: open_interest * mark_price, fundingEightHourPct: eight_hour_funding_rate, dayVolumeUsd: day_volume_usd };
    },
    candles: async (symbol, timeframe, from, to) => {
      if (to - from > PHOENIX_MAX_BARS * BAR_MS[timeframe]) throw new VenueError(400, `at most ${String(PHOENIX_MAX_BARS)} bars at once`);
      const bars = Bars.safeParse(await read(`/v1/candles_v2/${encodeURIComponent(symbol)}?timeframe=${timeframe}&from=${String(from)}&to=${String(to)}&limit=10000&includePartial=true`));
      const candles = bars.success ? GarudaCandles.safeParse({ candles: bars.data.bars }) : null;
      if (candles?.success !== true) throw new VenueError(502, "Phoenix's candles were not in the expected shape");
      return candles.data;
    },
    walletTrades: async (wallet, seen) => {
      const all: WalletTrade[] = [];
      let cursor: string | null = null;
      let missed = true;
      for (let page = 0; page < FILL_PAGES && missed; page += 1) {
        const r = Fills.safeParse(await read(`/v1/trader/${encodeURIComponent(wallet)}/trades-history?limit=${String(FILLS)}${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`));
        if (!r.success) throw new VenueError(502, "Phoenix's record of that wallet was not in the expected shape");
        const { data, hasMore, nextCursor } = r.data;
        all.push(...data);
        missed = !(seen === null || !hasMore || data.some((t) => later(t.place, seen) <= 0));
        if (nextCursor == null) break;
        cursor = nextCursor;
      }
      const sorted = all.sort((x, y) => later(x.place, y.place));
      if (seen === null) return { trades: sorted.slice(-1), missed: false };
      // New trades push older ones onto the next page, so one can come twice.
      const trades = sorted.filter((t, n) => later(t.place, seen) > 0 && later(t.place, sorted[n - 1]?.place ?? seen) > 0);
      return { trades, missed };
    },
  };
}

/**
 * Trading Phoenix on paper as an account of one's own. Phoenix sets no loss limits, so these are
 * Cognis's: wide outer lines that the person's own guardrails stay inside, and no target to stop at.
 */
export const OWN_ACCOUNT: ProgramRules = { id: "phoenix", name: "Phoenix", accountSize: 5_000_000_000n, fee: 0n, dailyLossBps: 1_000, maxDrawdownBps: 3_000, profitTargetBps: 1_000_000, minTradingDays: 0, bestDayMaxBps: null, profitSplitBps: 10_000 };

/** Garuda with Phoenix beside it: its account among the programs, and its prices when Garuda gives none. */
export const withPhoenix = (garuda: Venue, phoenix: Phoenix): Venue => ({
  ...garuda,
  rules: async () => [...(await garuda.rules()), OWN_ACCOUNT],
  markets: (): Promise<Market[]> => garuda.markets(),
  candles: async (symbol, timeframe, from, to) => {
    try {
      return await garuda.candles(symbol, timeframe, from, to);
    } catch (e) {
      // Garuda's own words are the ones worth keeping when neither answers.
      return phoenix.candles(symbol, timeframe, from, to).catch(() => Promise.reject(e instanceof Error ? e : new VenueError(502, "no prices")));
    }
  },
});

/** For filling the store: Phoenix first, whose limits are wider, then Garuda. */
export const phoenixFirst = (garuda: Pick<Venue, "candles">, phoenix: Phoenix): Pick<Venue, "candles"> => ({
  candles: (symbol, timeframe, from, to) => phoenix.candles(symbol, timeframe, from, to).catch(() => garuda.candles(symbol, timeframe, from, to)),
});
