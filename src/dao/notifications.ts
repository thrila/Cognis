import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow, parseRows } from "./rows.js";

export interface NotificationRow {
  id: string;
  userId: string;
  keyId: string | null;
  source: "agent" | "system" | "watch" | "run";
  agentName: string | null;
  severity: "info" | "notable" | "urgent";
  title: string;
  body: string;
  linksJson: string;
  dedupeKey: string | null;
  count: number;
  createdAt: number;
  readAt: number | null;
}

const Row = z
  .object({
    id: z.string(),
    user_id: z.string(),
    key_id: z.string().nullable(),
    source: z.enum(["agent", "system", "watch", "run"]),
    agent_name: z.string().nullable(),
    severity: z.enum(["info", "notable", "urgent"]),
    title: z.string(),
    body: z.string(),
    links_json: z.string(),
    dedupe_key: z.string().nullable(),
    count: z.number().int().min(1),
    created_at: z.number().int(),
    read_at: z.number().int().nullable(),
  })
  .transform(
    (r): NotificationRow => ({
      id: r.id,
      userId: r.user_id,
      keyId: r.key_id,
      source: r.source,
      agentName: r.agent_name,
      severity: r.severity,
      title: r.title,
      body: r.body,
      linksJson: r.links_json,
      dedupeKey: r.dedupe_key,
      count: r.count,
      createdAt: r.created_at,
      readAt: r.read_at,
    }),
  );

/** What fired: a watch or an alert. The table is one of two names written here, never input. */
export interface Firing {
  readonly table: "watches" | "alerts";
  readonly id: string;
}

export interface NotificationDao {
  /** Inserts the notification, or, when the id exists (a dedupe merge), counts one more. */
  upsert(row: Omit<NotificationRow, "count" | "readAt">): SqlStatement;
  /** Inserts only if the current firing of a watch or an alert is this notification (see migrations/0005). */
  insertForFiring(row: Omit<NotificationRow, "count" | "readAt">, from: Firing): SqlStatement;
  get(userId: string, id: string): Promise<NotificationRow | null>;
  /** For delivery workers only: they hold an id from the outbox, not a caller. */
  getForDelivery(id: string): Promise<NotificationRow | null>;
  /** What one key has sent, newest first. */
  listByKey(keyId: string, since: number, limit: number): Promise<NotificationRow[]>;
  /** The user's inbox, newest first. */
  listByUser(userId: string, since: number, limit: number): Promise<NotificationRow[]>;
  markRead(userId: string, id: string, at: number): SqlStatement;
}

class Notifications implements NotificationDao {
  constructor(private readonly db: SqlDb) {}

  upsert(r: Omit<NotificationRow, "count" | "readAt">): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO notifications (id, user_id, key_id, source, agent_name, severity, title, body, links_json, dedupe_key, count, created_at, read_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
         ON CONFLICT (id) DO UPDATE SET count = count + 1`,
      )
      .bind(r.id, r.userId, r.keyId, r.source, r.agentName, r.severity, r.title, r.body, r.linksJson, r.dedupeKey, r.createdAt);
  }

  insertForFiring(r: Omit<NotificationRow, "count" | "readAt">, from: Firing): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO notifications (id, user_id, key_id, source, agent_name, severity, title, body, links_json, dedupe_key, count, created_at, read_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL
         WHERE EXISTS (SELECT 1 FROM ${from.table} WHERE id = ? AND fire_id = ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(r.id, r.userId, r.keyId, r.source, r.agentName, r.severity, r.title, r.body, r.linksJson, r.dedupeKey, r.createdAt, from.id, r.id);
  }

  async get(userId: string, id: string): Promise<NotificationRow | null> {
    return parseOptionalRow("notifications", Row, await this.db.prepare("SELECT * FROM notifications WHERE user_id = ? AND id = ?").bind(userId, id).first());
  }

  async getForDelivery(id: string): Promise<NotificationRow | null> {
    return parseOptionalRow("notifications", Row, await this.db.prepare("SELECT * FROM notifications WHERE id = ?").bind(id).first());
  }

  async listByKey(keyId: string, since: number, limit: number): Promise<NotificationRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM notifications WHERE key_id = ? AND created_at >= ? ORDER BY created_at DESC, id LIMIT ?").bind(keyId, since, limit).all();
    return parseRows("notifications", Row, results);
  }

  async listByUser(userId: string, since: number, limit: number): Promise<NotificationRow[]> {
    const { results } = await this.db.prepare("SELECT * FROM notifications WHERE user_id = ? AND created_at >= ? ORDER BY created_at DESC, id LIMIT ?").bind(userId, since, limit).all();
    return parseRows("notifications", Row, results);
  }

  markRead(userId: string, id: string, at: number): SqlStatement {
    return this.db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL").bind(at, userId, id);
  }
}

export const newNotificationDao = (db: SqlDb): NotificationDao => new Notifications(db);
