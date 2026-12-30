import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

export interface PushDevice {
  /** SHA-256 of the endpoint. */
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string;
  createdAt: number;
}

const Row = z
  .object({ id: z.string(), user_id: z.string(), endpoint: z.string(), p256dh: z.string(), auth: z.string(), label: z.string(), created_at: z.number().int() })
  .transform((r): PushDevice => ({ id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, label: r.label, createdAt: r.created_at }));

export class PushDeviceDao {
  constructor(private readonly db: SqlDb) {}

  /** The same browser again replaces its row, and moves it when someone else signed in there. */
  upsertIfRoom(d: PushDevice, max: number): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO push_devices (id, user_id, endpoint, p256dh, auth, label, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM push_devices WHERE user_id = ? AND id <> ?) < ?
         ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, created_at = excluded.created_at`,
      )
      .bind(d.id, d.userId, d.endpoint, d.p256dh, d.auth, d.label, d.createdAt, d.userId, d.id, max);
  }

  async list(userId: string): Promise<PushDevice[]> {
    return parseRows("push_devices", Row, (await this.db.prepare("SELECT * FROM push_devices WHERE user_id = ? ORDER BY created_at, id").bind(userId).all()).results);
  }

  remove(userId: string, id: string): SqlStatement {
    return this.db.prepare("DELETE FROM push_devices WHERE user_id = ? AND id = ?").bind(userId, id);
  }

  /** Drops the push channel once no device is left for it. */
  channelIfEmpty(userId: string): SqlStatement {
    return this.db.prepare("DELETE FROM channels WHERE user_id = ? AND kind = 'push' AND NOT EXISTS (SELECT 1 FROM push_devices WHERE user_id = ?)").bind(userId, userId);
  }
}
