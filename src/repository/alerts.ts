import { AlertDao, type NewAlert, type Series } from "../dao/alerts.js";
import type { SqlDb } from "../dao/db.js";
import { newDeliveryDao, type Channel, type DeliveryDao } from "../dao/deliveries.js";
import { newNotificationDao, type NotificationDao } from "../dao/notifications.js";
import type { NewNotification } from "./notifications.js";

export type { AlertRow, NewAlert, Series } from "../dao/alerts.js";

// Market pattern alerts. Firing one is a single batch, as it is for watches: the claim, the
// notification and its deliveries, the last two written only if the claim is theirs (MN-AL-3).

export class AlertRepository {
  private readonly dao: AlertDao;
  private readonly notifications: NotificationDao;
  private readonly deliveries: DeliveryDao;

  constructor(private readonly db: SqlDb) {
    this.dao = new AlertDao(db);
    this.notifications = newNotificationDao(db);
    this.deliveries = newDeliveryDao(db);
  }

  get = (userId: string, id: string) => this.dao.get(userId, id);
  list = (userId: string) => this.dao.listByUser(userId);
  dueSeries: AlertDao["dueSeries"] = (tf, closed, before, limit) => this.dao.dueSeries(tf, closed, before, limit);
  dueIn: AlertDao["dueIn"] = (s, closed, limit) => this.dao.dueIn(s, closed, limit);

  /** False when the user already has `max`. */
  create = async (a: NewAlert, max: number): Promise<boolean> => (await this.dao.insertIfRoom(a, max).run()).meta.changes === 1;
  remove = async (userId: string, id: string): Promise<boolean> => (await this.dao.remove(userId, id).run()).meta.changes === 1;
  tried = async (s: Series, at: number): Promise<void> => {
    await this.dao.tried(s, at).run();
  };
  checked = async (id: string, bar: number): Promise<void> => {
    await this.dao.checked(id, bar).run();
  };

  /** False when it was not claimable: deleted, cooling down, or told by someone else. */
  async fire(id: string, bar: number, seen: number, cooldownMs: number, n: NewNotification, channels: readonly Channel[]): Promise<boolean> {
    const from = { table: "alerts" as const, id };
    const [claim] = await this.db.batch([
      this.dao.claimFire(id, bar, seen, cooldownMs, n.createdAt, n.id),
      this.notifications.insertForFiring(n, from),
      ...channels.map((c) => this.deliveries.insertForFiring(n.id, c, n.createdAt, from)),
    ]);
    return claim?.meta.changes === 1;
  }
}
