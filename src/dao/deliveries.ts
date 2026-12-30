import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import type { Firing } from "./notifications.js";
import { parseOptionalRow, parseRow, parseRows } from "./rows.js";

// The delivery state machine of spec/tla/Outbox.tla (the Fenced design). Every transition is
// one conditional UPDATE: a claim takes a lease and a new fencing token; starting a send and
// recording sent both require that token, so a Worker whose lease was taken over can do
// neither. Nothing ever moves a row out of 'sent' (MN-NT-2).

export type Channel = "telegram" | "webhook" | "push";
export type DeliveryStatus = "pending" | "claimed" | "sending" | "sent" | "failed";

export interface DeliveryRow {
  notificationId: string;
  channel: Channel;
  status: DeliveryStatus;
  attempts: number;
  token: number;
  holder: string | null;
  leaseUntil: number | null;
  nextAt: number;
  lastError: string | null;
}

const Row = z
  .object({
    notification_id: z.string(),
    channel: z.enum(["telegram", "webhook", "push"]),
    status: z.enum(["pending", "claimed", "sending", "sent", "failed"]),
    attempts: z.number().int(),
    token: z.number().int(),
    holder: z.string().nullable(),
    lease_until: z.number().int().nullable(),
    next_at: z.number().int(),
    last_error: z.string().nullable(),
  })
  .transform(
    (r): DeliveryRow => ({
      notificationId: r.notification_id,
      channel: r.channel,
      status: r.status,
      attempts: r.attempts,
      token: r.token,
      holder: r.holder,
      leaseUntil: r.lease_until,
      nextAt: r.next_at,
      lastError: r.last_error,
    }),
  );

const Claimed = z.object({ token: z.number().int() });

export interface DeliveryDao {
  /** A merge must not re-deliver: an existing row is left as it is. */
  insert(notificationId: string, channel: Channel, nextAt: number): SqlStatement;
  /** Inserts only if the notification is the current firing of a watch or an alert (see migrations/0005). */
  insertForFiring(notificationId: string, channel: Channel, nextAt: number, from: Firing): SqlStatement;
  get(notificationId: string, channel: Channel): Promise<DeliveryRow | null>;
  listFor(notificationId: string): Promise<DeliveryRow[]>;
  /** Pending rows that are due, and claims whose lease ran out. */
  due(now: number, limit: number): Promise<DeliveryRow[]>;
  /** Takes the lease; returns the new fencing token, or null if the row is not claimable. */
  claim(notificationId: string, channel: Channel, holder: string, now: number, leaseUntil: number): Promise<number | null>;
  /** claimed -> sending, only for the token's holder and only if the send can finish inside the lease. */
  beginSend(notificationId: string, channel: Channel, token: number, sendDeadline: number): SqlStatement;
  markSent(notificationId: string, channel: Channel, token: number): SqlStatement;
  /** A failed send: back to pending with a later next_at, or failed after the last attempt. */
  markFailed(notificationId: string, channel: Channel, token: number, error: string, nextAt: number, maxAttempts: number): SqlStatement;
}

class Deliveries implements DeliveryDao {
  constructor(private readonly db: SqlDb) {}

  insert(notificationId: string, channel: Channel, nextAt: number): SqlStatement {
    return this.db
      .prepare("INSERT INTO deliveries (notification_id, channel, status, next_at) VALUES (?, ?, 'pending', ?) ON CONFLICT (notification_id, channel) DO NOTHING")
      .bind(notificationId, channel, nextAt);
  }

  insertForFiring(notificationId: string, channel: Channel, nextAt: number, from: Firing): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO deliveries (notification_id, channel, status, next_at)
         SELECT ?, ?, 'pending', ? WHERE EXISTS (SELECT 1 FROM ${from.table} WHERE id = ? AND fire_id = ?)
         ON CONFLICT (notification_id, channel) DO NOTHING`,
      )
      .bind(notificationId, channel, nextAt, from.id, notificationId);
  }

  async get(notificationId: string, channel: Channel): Promise<DeliveryRow | null> {
    return parseOptionalRow("deliveries", Row, await this.db.prepare("SELECT * FROM deliveries WHERE notification_id = ? AND channel = ?").bind(notificationId, channel).first());
  }

  async listFor(notificationId: string): Promise<DeliveryRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM deliveries WHERE notification_id = ? ORDER BY channel").bind(notificationId).all();
    return parseRows("deliveries", Row, results);
  }

  async due(now: number, limit: number): Promise<DeliveryRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM deliveries
         WHERE (status = 'pending' AND next_at <= ?) OR (status IN ('claimed', 'sending') AND lease_until <= ?)
         ORDER BY next_at LIMIT ?`,
      )
      .bind(now, now, limit)
      .all();
    return parseRows("deliveries", Row, results);
  }

  async claim(notificationId: string, channel: Channel, holder: string, now: number, leaseUntil: number): Promise<number | null> {
    const row = await this.db
      .prepare(
        `UPDATE deliveries SET status = 'claimed', holder = ?, token = token + 1, lease_until = ?
         WHERE notification_id = ? AND channel = ?
           AND ((status = 'pending' AND next_at <= ?) OR (status IN ('claimed', 'sending') AND lease_until <= ?))
         RETURNING token`,
      )
      .bind(holder, leaseUntil, notificationId, channel, now, now)
      .first();
    return row === null ? null : parseRow("deliveries", Claimed, row).token;
  }

  beginSend(notificationId: string, channel: Channel, token: number, sendDeadline: number): SqlStatement {
    return this.db
      .prepare("UPDATE deliveries SET status = 'sending' WHERE notification_id = ? AND channel = ? AND token = ? AND status = 'claimed' AND lease_until > ?")
      .bind(notificationId, channel, token, sendDeadline);
  }

  markSent(notificationId: string, channel: Channel, token: number): SqlStatement {
    return this.db
      .prepare("UPDATE deliveries SET status = 'sent', holder = NULL, attempts = attempts + 1, last_error = NULL WHERE notification_id = ? AND channel = ? AND token = ? AND status = 'sending'")
      .bind(notificationId, channel, token);
  }

  markFailed(notificationId: string, channel: Channel, token: number, error: string, nextAt: number, maxAttempts: number): SqlStatement {
    return this.db
      .prepare(
        `UPDATE deliveries
         SET status = CASE WHEN attempts + 1 >= ? THEN 'failed' ELSE 'pending' END,
             attempts = attempts + 1, holder = NULL, lease_until = NULL, next_at = ?, last_error = ?
         WHERE notification_id = ? AND channel = ? AND token = ? AND status IN ('claimed', 'sending')`,
      )
      .bind(maxAttempts, nextAt, error, notificationId, channel, token);
  }
}

export const newDeliveryDao = (db: SqlDb): DeliveryDao => new Deliveries(db);
