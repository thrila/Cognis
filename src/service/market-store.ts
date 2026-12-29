import { z } from "zod";
import { decodeCandles, encodeCandles } from "../core/candle-codec.js";
import { closedCandles } from "../core/playbook.js";
import { MarketStoreDao, type SeriesRow, type StoredSeries } from "../repository/market-store.js";
import { BAR_MS, ProgramJson, programJson, TIMEFRAMES, type Candle, type Market, type ProgramRules, type Timeframe } from "../model/venue.js";
import { CSV_HEAD, csvLine } from "../core/record.js";
import type { Clock } from "../platform/clock.js";
import { MAX_BARS_PER_CALL } from "../platform/garuda.js";
import type { MarketData } from "./execution.js";

// Garuda's data, kept (SPEC.md "Market store"): the last good rules and markets for when it does
// not answer, and closed candles, filled a few pages a minute by the cron.

/** One request to Garuda while filling. */
const PAGE_BARS = 864;
/** New bars are read live until this many wait, so stored pages stay full. */
const HEAD_BARS = 288;
/** This many empty pages in a row going back means the history starts here. */
const EMPTY_LIMIT = 4;
/** How much a backtest may use. */
export const HISTORY_BARS = 3_000;
/** The fewest stored bars worth a backtest when Garuda does not answer. */
const ENOUGH_BARS = 500;
const COPY_EVERY_MS = 3_600_000;
const PAGES_PER_READ = 20;
/** Requests one backtest may spend on lengthening its own history: enough for HISTORY_BARS. */
const DEEPEN_PAGES = 4;

/**
 * Requests to Garuda that people's backtests may spend on older bars, a minute, over everyone
 * this isolate serves. Without a ceiling, one person testing many markets would leave the
 * executor none of the thirty Garuda allows (MN-ST-5).
 */
export function newSpare(clock: Clock, perWindow: number, windowMs = 60_000): () => boolean {
  let spent: number[] = [];
  return () => {
    const now = clock.now();
    spent = spent.filter((at) => now - at < windowMs);
    if (spent.length >= perWindow) return false;
    spent.push(now);
    return true;
  };
}

const Markets = z.array(z.object({ symbol: z.string(), class: z.string(), maxLeverage: z.number(), tradable: z.boolean() }));

/** `at` is when Garuda said it. `current` is false when it is a kept copy (MN-ST-4). */
export interface Published<T> {
  value: T;
  at: number;
  current: boolean;
}

export interface CandleSource {
  candles(symbol: string, timeframe: Timeframe, from: number, to: number): Promise<Candle[]>;
}

export class MarketStore {
  constructor(
    private readonly dao: MarketStoreDao,
    private readonly data: Pick<MarketData, "rules" | "markets" | "window">,
    private readonly venue: CandleSource,
    private readonly clock: Clock,
    /** Asked before each request made to lengthen a backtest's history. */
    private readonly spare: () => boolean = () => false,
    /** Where people's charts and backtests read the newest bars; filling always asks Garuda itself. */
    private readonly newest: CandleSource = venue,
  ) {}

  private async published<T>(kind: "rules" | "markets", ask: () => Promise<T>, write: (v: T) => string, read: (json: unknown) => T): Promise<Published<T>> {
    const now = this.clock.now();
    try {
      const value = await ask();
      // Keeping the copy is a courtesy to a later request; this one has its answer.
      const kept = await this.dao.copy(kind).catch(() => null);
      if (kept === null || now - kept.savedAt >= COPY_EVERY_MS) await this.dao.saveCopy(kind, write(value), now).catch((e: unknown) => console.error("venue copy", e instanceof Error ? e.message : ""));
      return { value, at: now, current: true };
    } catch (e) {
      const kept = await this.dao.copy(kind);
      if (kept === null) throw e;
      return { value: read(JSON.parse(kept.bodyJson)), at: kept.savedAt, current: false };
    }
  }

  rules = (): Promise<Published<ProgramRules[]>> =>
    this.published(
      "rules",
      () => this.data.rules(),
      (r) => `[${r.map(programJson).join(",")}]`,
      (j) => z.array(ProgramJson).parse(j),
    );
  markets = (): Promise<Published<Market[]>> =>
    this.published(
      "markets",
      () => this.data.markets(),
      (m) => JSON.stringify(m),
      (j) => Markets.parse(j),
    );

  /** Stored bars in [from, to), at most `limit` pages of them. */
  private async stored(symbol: string, tf: Timeframe, from: number, to: number, limit = 1_000): Promise<Candle[]> {
    const pages = await this.dao.pages(symbol, tf, from, to, limit);
    return pages.flatMap((p) => decodeCandles(p.data, p.first, BAR_MS[tf])).filter((c) => c.time >= from && c.time < to);
  }

  /**
   * Fetches this market's older bars now rather than when the cron reaches it. A slow strategy
   * trades a few times a month, so a short history leaves too few trades to judge it by.
   */
  private async deepen(symbol: string, tf: Timeframe): Promise<void> {
    for (let i = 0; i < DEEPEN_PAGES; i += 1) {
      const s = await this.dao.series(symbol, tf);
      if (s !== null && (s.emptyPages >= EMPTY_LIMIT || (s.newest - s.oldest) / BAR_MS[tf] >= HISTORY_BARS)) return;
      if (!this.spare()) return;
      try {
        if ((await this.fillOne(symbol, tf)) !== "stored") return;
      } catch (e) {
        // The test still runs, on what there is.
        console.error(`deepen ${symbol} ${tf}`, e instanceof Error ? e.message : "");
        return;
      }
    }
  }

  /** The bars a backtest runs on: stored ones, then the newest from Garuda. */
  async history(symbol: string, tf: Timeframe): Promise<Candle[]> {
    await this.deepen(symbol, tf);
    const now = this.clock.now();
    const s = await this.dao.series(symbol, tf);
    const behind = s === null ? Infinity : (now - s.newest) / BAR_MS[tf];
    // Too far behind to join up with one request: use Garuda's own window.
    // Likewise while the store holds less than that window does.
    if (s === null || behind > PAGE_BARS || (s.newest - s.oldest) / BAR_MS[tf] < MAX_BARS_PER_CALL) {
      try {
        return await this.data.window(symbol, tf);
      } catch (e) {
        // A shorter test on stored bars says more than no test; its dates show what it covers.
        const kept = s === null ? [] : await this.stored(symbol, tf, now - HISTORY_BARS * BAR_MS[tf], s.newest);
        if (kept.length < ENOUGH_BARS) throw e;
        return kept;
      }
    }
    const old = await this.stored(symbol, tf, now - HISTORY_BARS * BAR_MS[tf], s.newest);
    try {
      return [...old, ...(await this.newest.candles(symbol, tf, s.newest, now)).filter((c) => c.time >= s.newest)];
    } catch (e) {
      if (old.length < ENOUGH_BARS) throw e;
      return old;
    }
  }

  /** The latest `bars` before `to`, for a chart. The last one may still be forming. */
  async latest(symbol: string, tf: Timeframe, bars: number, to: number | null): Promise<Candle[]> {
    const now = this.clock.now();
    const end = to ?? now + 1;
    const from = end - bars * BAR_MS[tf];
    const s = await this.dao.series(symbol, tf);
    if (s !== null && s.oldest <= from && s.newest >= Math.min(end, now)) return (await this.stored(symbol, tf, from, end)).slice(-bars);
    if (s !== null && s.oldest <= from && end - s.newest <= PAGE_BARS * BAR_MS[tf]) {
      const old = await this.stored(symbol, tf, from, s.newest);
      try {
        return [...old, ...(await this.newest.candles(symbol, tf, s.newest, end)).filter((c) => c.time >= s.newest && c.time < end)].slice(-bars);
      } catch (e) {
        if (old.length === 0) throw e;
        return old.slice(-bars);
      }
    }
    return (await this.newest.candles(symbol, tf, from, end)).filter((c) => c.time < end).slice(-bars);
  }

  /** The bars of a range again, to check a test that read them: stored ones when the store reaches that far. */
  async range(symbol: string, tf: Timeframe, from: number, to: number): Promise<Candle[]> {
    const s = await this.dao.series(symbol, tf);
    return s !== null && s.oldest <= from && s.newest >= to ? this.stored(symbol, tf, from, to) : (await this.history(symbol, tf)).filter((c) => c.time >= from && c.time < to);
  }

  /** Every stored bar in a range as CSV, a few pages at a time. */
  async *csv(symbol: string, tf: Timeframe, from: number, to: number, text: (v: bigint) => string): AsyncGenerator<string> {
    yield CSV_HEAD;
    let at = from;
    for (;;) {
      const bars = await this.stored(symbol, tf, at, to, PAGES_PER_READ);
      const last = bars.at(-1);
      if (last === undefined) return;
      yield bars.map((c) => csvLine(c, text)).join("");
      at = last.time + 1;
    }
  }

  totals = (): Promise<StoredSeries[]> => this.dao.totals();

  /** One filling step for one series. "idle" when it needs nothing yet. */
  async fillOne(symbol: string, tf: Timeframe): Promise<"stored" | "idle" | "lost"> {
    const bar = BAR_MS[tf];
    const now = this.clock.now();
    const was = await this.dao.series(symbol, tf);
    const grid = Math.floor(now / bar) * bar;
    const waiting = was === null ? PAGE_BARS : (grid - was.newest) / bar;
    const head = waiting >= HEAD_BARS;
    if (!head && was !== null && was.emptyPages >= EMPTY_LIMIT) return "idle";

    const from = was === null ? grid - PAGE_BARS * bar : head ? was.newest : was.oldest - PAGE_BARS * bar;
    const to = head ? Math.min(grid, from + PAGE_BARS * bar) : (was?.oldest ?? grid);
    const got = closedCandles(await this.venue.candles(symbol, tf, from, to), tf, now).filter((c) => c.time >= from && c.time < to && c.time % bar === 0);
    const bars = got.filter((c, i) => i === 0 || c.time > (got[i - 1]?.time ?? 0));
    const first = bars[0];
    const last = bars.at(-1);
    // Garuda may be a bar or two behind: go no further than the last bar it gave, so what comes
    // late is asked for again. A page that ended a day ago is as full as it will be.
    const end = to <= now - 86_400_000 ? to : last === undefined ? from : last.time + bar;
    const next: SeriesRow = {
      symbol,
      timeframe: tf,
      oldest: head ? (was?.oldest ?? from) : from,
      newest: head ? end : (was?.newest ?? end),
      emptyPages: head ? (was?.emptyPages ?? 0) : bars.length === 0 ? (was?.emptyPages ?? 0) + 1 : 0,
      checkedAt: now,
    };
    const page = first === undefined || last === undefined ? null : { first: first.time, last: last.time, bars: bars.length, data: encodeCandles(bars, bar) };
    return (await this.dao.extend(was, next, page)) ? "stored" : "lost";
  }

  /** The cron's share of work: up to `budget` requests, the least recently filled series first. */
  async fill(budget: number): Promise<number> {
    const symbols = (await this.markets()).value.map((m) => m.symbol);
    const known = await this.dao.allSeries();
    const seen = new Set(known.map((s) => `${s.symbol} ${s.timeframe}`));
    // Hourly bars first: most playbooks use them.
    const order: Timeframe[] = ["1h", ...TIMEFRAMES.filter((t) => t !== "1h")];
    const fresh = order.flatMap((timeframe) => symbols.filter((s) => !seen.has(`${s} ${timeframe}`)).map((symbol) => ({ symbol, timeframe })));
    const live = known.filter((s) => symbols.includes(s.symbol) && (s.emptyPages < EMPTY_LIMIT || this.clock.now() - s.newest >= HEAD_BARS * BAR_MS[s.timeframe]));
    let left = budget;
    for (const s of [...fresh, ...live]) {
      if (left <= 0) break;
      try {
        if ((await this.fillOne(s.symbol, s.timeframe)) !== "idle") left -= 1;
      } catch (e) {
        // One market failing should not hold up the rest, but it does use up a request.
        console.error(`candles ${s.symbol} ${s.timeframe}`, e instanceof Error ? e.message : "");
        left -= 1;
      }
    }
    return budget - left;
  }
}
