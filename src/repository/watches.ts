import type { SqlDb } from "../dao/db.js";
import {
  newDeliveryDao,
  type Channel,
  type DeliveryDao,
} from "../dao/deliveries.js";
import {
  newNotificationDao,
  type NotificationDao,
} from "../dao/notifications.js";
import { newWatchDao, type NewWatch, type WatchDao } from "../dao/watches.js";
import type { NewNotification } from "./notifications.js";

export type { NewWatch, WatchRow } from "../dao/watches.js";

// Watches, and the one unit of work that fires one: the claim, the notification and its
// deliveries in one D1 batch. The notification and deliveries are written only if this
// batch's claim made them the watch's current firing, so two evaluators racing on the same
// tick leave one notification, and a crash leaves either the firing with its notification or
// neither (the outbox rule, MN-NT-1, for watches).

export interface WatchRepository {
  /** False when the user already has `max` watches. */
  create(row: NewWatch, max: number): Promise<boolean>;
  get: WatchDao["get"];
  list: WatchDao["listByUser"];
  active: WatchDao["listActive"];
  remove(userId: string, id: string): Promise<boolean>;
  /** False when the watch was not claimable (cooling down, expired, deleted, or fired by someone else). */
  fire(
    watchId: string,
    tape: string,
    tick: number,
    n: NewNotification,
    channels: readonly Channel[],
  ): Promise<boolean>;
}

class Watches implements WatchRepository {
  private readonly watches: WatchDao;
  private readonly notifications: NotificationDao;
  private readonly deliveries: DeliveryDao;

  constructor(private readonly db: SqlDb) {
    this.watches = newWatchDao(db);
    this.notifications = newNotificationDao(db);
    this.deliveries = newDeliveryDao(db);
  }

  get: WatchDao["get"] = (userId, id) => this.watches.get(userId, id);
  list: WatchDao["listByUser"] = (userId) => this.watches.listByUser(userId);
  active: WatchDao["listActive"] = (now, limit) =>
    this.watches.listActive(now, limit);

  async create(row: NewWatch, max: number): Promise<boolean> {
    return (await this.watches.insertIfRoom(row, max).run()).meta.changes === 1;
  }

  async remove(userId: string, id: string): Promise<boolean> {
    return (await this.watches.remove(userId, id).run()).meta.changes === 1;
  }

  async fire(
    watchId: string,
    tape: string,
    tick: number,
    n: NewNotification,
    channels: readonly Channel[],
  ): Promise<boolean> {
    const [claim] = await this.db.batch([
      this.watches.claimFire(watchId, tape, tick, n.createdAt, n.id),
      this.notifications.insertForFiring(n, { table: "watches", id: watchId }),
      ...channels.map((c) =>
        this.deliveries.insertForFiring(n.id, c, n.createdAt, { table: "watches", id: watchId }),
      ),
    ]);
    return claim?.meta.changes === 1;
  }
}

export const newWatchRepository = (db: SqlDb): WatchRepository =>
  new Watches(db);
