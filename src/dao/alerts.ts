import { z } from "zod";
import { TIMEFRAMES, type Timeframe } from "../model/venue.js";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

export interface AlertRow {
  id: string;
  userId: string;
  name: string;
  symbol: string;
  timeframe: Timeframe;
  patternJson: string;
  severity: "info" | "notable" | "urgent";
  cooldownBars: number;
  sureJson: string;
  /** The newest closed bar it has been judged on. */
  checkedBar: number;
  firedBar: number | null;
  firedAt: number | null;
  firedCount: number;
  createdAt: number;
}
export type NewAlert = Omit<AlertRow, "firedBar" | "firedAt" | "firedCount">;
export interface Series {
  symbol: string;
  timeframe: Timeframe;
}

const Frame = z.enum(TIMEFRAMES);
const Row = z
  .object({
    id: z.string(),
    user_id: z.string(),
    name: z.string(),
    symbol: z.string(),
    timeframe: Frame,
    pattern_json: z.string(),
    severity: z.enum(["info", "notable", "urgent"]),
    cooldown_bars: z.number().int().min(0),
    sure_json: z.string(),
    checked_bar: z.number().int(),
    fired_bar: z.number().int().nullable(),
    fired_at: z.number().int().nullable(),
    fired_count: z.number().int(),
    created_at: z.number().int(),
  })
  .transform((r): AlertRow => ({ id: r.id, userId: r.user_id, name: r.name, symbol: r.symbol, timeframe: r.timeframe, patternJson: r.pattern_json, severity: r.severity, cooldownBars: r.cooldown_bars, sureJson: r.sure_json, checkedBar: r.checked_bar, firedBar: r.fired_bar, firedAt: r.fired_at, firedCount: r.fired_count, createdAt: r.created_at }));
const SeriesRow = z.object({ symbol: z.string(), timeframe: Frame });

export class AlertDao {
  constructor(private readonly db: SqlDb) {}

  /** Inserts only while the user has fewer than `max`; one statement, so it cannot race past the cap. */
  insertIfRoom(a: NewAlert, max: number): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO alerts (id, user_id, name, symbol, timeframe, pattern_json, severity, cooldown_bars, sure_json, checked_bar, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM alerts WHERE user_id = ?) < ?`,
      )
      .bind(a.id, a.userId, a.name, a.symbol, a.timeframe, a.patternJson, a.severity, a.cooldownBars, a.sureJson, a.checkedBar, a.createdAt, a.userId, max);
  }

  async get(userId: string, id: string): Promise<AlertRow | null> {
    return parseOptionalRow("alerts", Row, await this.db.prepare("SELECT * FROM alerts WHERE user_id = ? AND id = ?").bind(userId, id).first());
  }

  async listByUser(userId: string): Promise<AlertRow[]> {
    return parseRows("alerts", Row, (await this.db.prepare("SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC, id").bind(userId).all()).results);
  }

  remove(userId: string, id: string): SqlStatement {
    return this.db.prepare("DELETE FROM alerts WHERE user_id = ? AND id = ?").bind(userId, id);
  }

  /** Markets on one timeframe with a closed bar still to judge, the longest untried first. */
  async dueSeries(timeframe: Timeframe, closed: number, triedBefore: number, limit: number): Promise<(Series & { triedAt: number })[]> {
    const { results } = await this.db
      .prepare("SELECT symbol, timeframe, MIN(tried_at) AS tried_at FROM alerts WHERE timeframe = ? AND checked_bar < ? AND tried_at < ? GROUP BY symbol, timeframe ORDER BY MIN(tried_at), symbol LIMIT ?")
      .bind(timeframe, closed, triedBefore, limit)
      .all();
    return parseRows("alerts", SeriesRow.extend({ tried_at: z.number().int() }), results).map((r) => ({ symbol: r.symbol, timeframe: r.timeframe, triedAt: r.tried_at }));
  }

  async dueIn(s: Series, closed: number, limit: number): Promise<AlertRow[]> {
    return parseRows("alerts", Row, (await this.db.prepare("SELECT * FROM alerts WHERE symbol = ? AND timeframe = ? AND checked_bar < ? ORDER BY checked_bar, id LIMIT ?").bind(s.symbol, s.timeframe, closed, limit).all()).results);
  }

  tried(s: Series, at: number): SqlStatement {
    return this.db.prepare("UPDATE alerts SET tried_at = ? WHERE symbol = ? AND timeframe = ?").bind(at, s.symbol, s.timeframe);
  }

  /** Judged up to `bar` with nothing to tell. Never moves back. */
  checked(id: string, bar: number): SqlStatement {
    return this.db.prepare("UPDATE alerts SET checked_bar = ? WHERE id = ? AND checked_bar < ?").bind(bar, id, bar);
  }

  /** Records a firing on `bar`, only if that bar is still unjudged and out of the cooldown (MN-AL-2). */
  claimFire(id: string, bar: number, seen: number, cooldownMs: number, at: number, fireId: string): SqlStatement {
    return this.db
      .prepare(
        `UPDATE alerts SET fired_bar = ?, fired_at = ?, fired_count = fired_count + 1, fire_id = ?, checked_bar = ?
         WHERE id = ? AND checked_bar < ? AND (fired_bar IS NULL OR fired_bar + ? < ?)`,
      )
      .bind(bar, at, fireId, Math.max(bar, seen), id, bar, cooldownMs, bar);
  }
}
