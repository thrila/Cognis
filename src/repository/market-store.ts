import { z } from "zod";
import type { Timeframe } from "../model/venue.js";
import type { SqlDb } from "../dao/db.js";
import { parseOptionalRow, parseRow, parseRows } from "../dao/rows.js";

// Garuda's last good copies, and its closed candles in pages that are written once.

const Copy = z.object({ body_json: z.string(), saved_at: z.number().int() }).transform((r) => ({ bodyJson: r.body_json, savedAt: r.saved_at }));
const Page = z.object({ first: z.number().int(), last: z.number().int(), data: z.string(), volumes: z.string().nullable() });
export type PageRow = z.output<typeof Page>;
const Series = z
  .object({ symbol: z.string(), timeframe: z.enum(["5m", "15m", "1h", "4h"]), oldest: z.number().int(), newest: z.number().int(), empty_pages: z.number().int(), checked_at: z.number().int() })
  .transform((r) => ({ symbol: r.symbol, timeframe: r.timeframe, oldest: r.oldest, newest: r.newest, emptyPages: r.empty_pages, checkedAt: r.checked_at }));
export type SeriesRow = z.output<typeof Series>;
const Total = z.object({ symbol: z.string(), timeframe: z.string(), bars: z.number().int(), first: z.number().int(), last: z.number().int() });
export type StoredSeries = z.output<typeof Total>;

export interface NewPage extends PageRow {
  bars: number;
}

export class MarketStoreDao {
  constructor(private readonly db: SqlDb) {}

  async copy(kind: "rules" | "markets"): Promise<z.output<typeof Copy> | null> {
    return parseOptionalRow("venue_copies", Copy, await this.db.prepare("SELECT body_json, saved_at FROM venue_copies WHERE kind = ?").bind(kind).first());
  }

  async saveCopy(kind: "rules" | "markets", bodyJson: string, at: number): Promise<void> {
    await this.db.prepare("INSERT INTO venue_copies (kind, body_json, saved_at) VALUES (?, ?, ?) ON CONFLICT (kind) DO UPDATE SET body_json = excluded.body_json, saved_at = excluded.saved_at WHERE excluded.saved_at > saved_at").bind(kind, bodyJson, at).run();
  }

  async series(symbol: string, timeframe: Timeframe): Promise<SeriesRow | null> {
    return parseOptionalRow("candle_series", Series, await this.db.prepare("SELECT * FROM candle_series WHERE symbol = ? AND timeframe = ?").bind(symbol, timeframe).first());
  }

  async allSeries(): Promise<SeriesRow[]> {
    return parseRows("candle_series", Series, (await this.db.prepare("SELECT * FROM candle_series ORDER BY checked_at, symbol, timeframe").all()).results);
  }

  /** Pages holding any bar in [from, to), oldest first. */
  async pages(symbol: string, timeframe: Timeframe, from: number, to: number, limit: number): Promise<PageRow[]> {
    const { results } = await this.db.prepare("SELECT first, last, data, volumes FROM candle_pages WHERE symbol = ? AND timeframe = ? AND first < ? AND last >= ? ORDER BY first LIMIT ?").bind(symbol, timeframe, to, from, limit).all();
    return parseRows("candle_pages", Page, results);
  }

  /** The newest pages stored before volume was read, that reach past `from`. */
  async unmeasured(symbol: string, timeframe: Timeframe, from: number, limit: number): Promise<PageRow[]> {
    const { results } = await this.db.prepare("SELECT first, last, data, volumes FROM candle_pages WHERE symbol = ? AND timeframe = ? AND last >= ? AND volumes IS NULL ORDER BY first DESC LIMIT ?").bind(symbol, timeframe, from, limit).all();
    return parseRows("candle_pages", Page, results);
  }
  /** Any one market with such a page, for the cron. */
  async nextUnmeasured(): Promise<{ symbol: string; timeframe: Timeframe } | null> {
    const Which = z.object({ symbol: z.string(), timeframe: z.enum(["5m", "15m", "1h", "4h"]) });
    return parseOptionalRow("candle_pages", Which, await this.db.prepare("SELECT symbol, timeframe FROM candle_pages WHERE volumes IS NULL ORDER BY last DESC LIMIT 1").first());
  }
  /** Gives a page its volumes, once. Its prices are not touched (MN-ST-1). */
  async measure(symbol: string, timeframe: Timeframe, first: number, volumes: string): Promise<boolean> {
    const done = await this.db.prepare("UPDATE candle_pages SET volumes = ? WHERE symbol = ? AND timeframe = ? AND first = ? AND volumes IS NULL").bind(volumes, symbol, timeframe, first).run();
    return done.meta.changes === 1;
  }

  async totals(): Promise<StoredSeries[]> {
    return parseRows("candle_pages", Total, (await this.db.prepare("SELECT symbol, timeframe, SUM(bars) AS bars, MIN(first) AS first, MAX(last) AS last FROM candle_pages GROUP BY symbol, timeframe ORDER BY symbol, timeframe").all()).results);
  }

  /**
   * Moves a series from `was` to `now` and stores the page that move covers, both or neither.
   * False: another filler moved it first, and nothing was written (MN-ST-2).
   */
  async extend(was: SeriesRow | null, now: SeriesRow, page: NewPage | null): Promise<boolean> {
    const key = [now.symbol, now.timeframe];
    // The page goes first, and only while the series still stands where this filler saw it.
    const still =
      was === null ? { sql: "NOT EXISTS (SELECT 1 FROM candle_series WHERE symbol = ? AND timeframe = ?)", values: key } : { sql: "EXISTS (SELECT 1 FROM candle_series WHERE symbol = ? AND timeframe = ? AND oldest = ? AND newest = ? AND empty_pages = ?)", values: [...key, was.oldest, was.newest, was.emptyPages] };
    const move =
      was === null
        ? this.db.prepare("INSERT OR IGNORE INTO candle_series (symbol, timeframe, oldest, newest, empty_pages, checked_at) VALUES (?, ?, ?, ?, ?, ?)").bind(...key, now.oldest, now.newest, now.emptyPages, now.checkedAt)
        : this.db.prepare("UPDATE candle_series SET oldest = ?, newest = ?, empty_pages = ?, checked_at = ? WHERE symbol = ? AND timeframe = ? AND oldest = ? AND newest = ? AND empty_pages = ?").bind(now.oldest, now.newest, now.emptyPages, now.checkedAt, ...key, was.oldest, was.newest, was.emptyPages);
    const store = page === null ? [] : [this.db.prepare(`INSERT INTO candle_pages (symbol, timeframe, first, last, bars, data, volumes) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${still.sql}`).bind(...key, page.first, page.last, page.bars, page.data, page.volumes, ...still.values)];
    const done = await this.db.batch([...store, move]);
    return parseRow("candle_series", z.number().int(), done.at(-1)?.meta.changes) === 1;
  }
}
