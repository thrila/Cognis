import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

export interface WatchRow {
  id: string;
  userId: string;
  name: string;
  specJson: string;
  severity: "info" | "notable" | "urgent";
  cooldownTicks: number;
  expiresAt: number | null;
  lastFiredTape: string | null;
  lastFiredTick: number | null;
  lastFiredAt: number | null;
  createdAt: number;
}

export type NewWatch = Omit<
  WatchRow,
  "lastFiredTape" | "lastFiredTick" | "lastFiredAt"
>;

const Row = z
  .object({
    id: z.string(),
    user_id: z.string(),
    name: z.string(),
    spec_json: z.string(),
    severity: z.enum(["info", "notable", "urgent"]),
    cooldown_ticks: z.number().int().min(0),
    expires_at: z.number().int().nullable(),
    last_fired_tape: z.string().nullable(),
    last_fired_tick: z.number().int().nullable(),
    last_fired_at: z.number().int().nullable(),
    created_at: z.number().int(),
  })
  .transform((r): WatchRow => ({
    id: r.id,
    userId: r.user_id,
    name: r.name,
    specJson: r.spec_json,
    severity: r.severity,
    cooldownTicks: r.cooldown_ticks,
    expiresAt: r.expires_at,
    lastFiredTape: r.last_fired_tape,
    lastFiredTick: r.last_fired_tick,
    lastFiredAt: r.last_fired_at,
    createdAt: r.created_at,
  }));

export interface WatchDao {
  /** Inserts only while the user has fewer than `max` watches; one statement, so it cannot race past the cap. */
  insertIfRoom(row: NewWatch, max: number): SqlStatement;
  get(userId: string, id: string): Promise<WatchRow | null>;
  listByUser(userId: string): Promise<WatchRow[]>;
  /** Watches not expired at `now`, oldest first. */
  listActive(now: number, limit: number): Promise<WatchRow[]>;
  remove(userId: string, id: string): SqlStatement;
  /**
   * Records a firing at (tape, tick) and makes `fireId` the watch's current firing, only if the
   * watch exists, has not expired and is out of its cooldown on that tape.
   */
  claimFire(
    id: string,
    tape: string,
    tick: number,
    at: number,
    fireId: string,
  ): SqlStatement;
}

class Watches implements WatchDao {
  constructor(private readonly db: SqlDb) {}

  insertIfRoom(r: NewWatch, max: number): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO watches (id, user_id, name, spec_json, severity, cooldown_ticks, expires_at, last_fired_tape, last_fired_tick, last_fired_at, fire_id, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?
         WHERE (SELECT COUNT(*) FROM watches WHERE user_id = ?) < ?`,
      )
      .bind(
        r.id,
        r.userId,
        r.name,
        r.specJson,
        r.severity,
        r.cooldownTicks,
        r.expiresAt,
        r.createdAt,
        r.userId,
        max,
      );
  }

  async get(userId: string, id: string): Promise<WatchRow | null> {
    return parseOptionalRow(
      "watches",
      Row,
      await this.db
        .prepare("SELECT * FROM watches WHERE user_id = ? AND id = ?")
        .bind(userId, id)
        .first(),
    );
  }

  async listByUser(userId: string): Promise<WatchRow[]> {
    const { results } = await this.db
      .prepare(
        "SELECT * FROM watches WHERE user_id = ? ORDER BY created_at, id",
      )
      .bind(userId)
      .all();
    return parseRows("watches", Row, results);
  }

  async listActive(now: number, limit: number): Promise<WatchRow[]> {
    const { results } = await this.db
      .prepare(
        "SELECT * FROM watches WHERE expires_at IS NULL OR expires_at > ? ORDER BY created_at, id LIMIT ?",
      )
      .bind(now, limit)
      .all();
    return parseRows("watches", Row, results);
  }

  remove(userId: string, id: string): SqlStatement {
    return this.db
      .prepare("DELETE FROM watches WHERE user_id = ? AND id = ?")
      .bind(userId, id);
  }

  claimFire(
    id: string,
    tape: string,
    tick: number,
    at: number,
    fireId: string,
  ): SqlStatement {
    return this.db
      .prepare(
        `UPDATE watches SET last_fired_tape = ?, last_fired_tick = ?, last_fired_at = ?, fire_id = ?
         WHERE id = ? AND (expires_at IS NULL OR expires_at > ?)
           AND (last_fired_tick IS NULL OR last_fired_tape IS NOT ? OR last_fired_tick + cooldown_ticks < ?)`,
      )
      .bind(tape, tick, at, fireId, id, at, tape, tick);
  }
}

export const newWatchDao = (db: SqlDb): WatchDao => new Watches(db);
