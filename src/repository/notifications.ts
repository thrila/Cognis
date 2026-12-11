import { newChannelDao, type ChannelDao, type ChannelRow } from "../dao/channels.js";
import type { SqlDb } from "../dao/db.js";
import { newDeliveryDao, type Channel, type DeliveryDao } from "../dao/deliveries.js";
import { newNotificationDao, type NotificationDao, type NotificationRow } from "../dao/notifications.js";
import { newTelegramLinkDao, type TelegramLinkDao } from "../dao/telegram-links.js";

export type { ChannelRow } from "../dao/channels.js";
export type { Channel, DeliveryRow, DeliveryStatus } from "../dao/deliveries.js";
export type { NotificationRow } from "../dao/notifications.js";

export type NewNotification = Omit<NotificationRow, "count" | "readAt">;

// The outbox. `record` is the one unit of work MN-NT-1 rests on: the notification and every
// delivery row go in one D1 batch, so a crash at any point leaves either all of them or none,
// and the id is returned only after the batch commits.

export interface NotificationRepository {
  record(n: NewNotification, channels: readonly Channel[], now: number): Promise<void>;
  get: NotificationDao["get"];
  getForDelivery: NotificationDao["getForDelivery"];
  listByKey: NotificationDao["listByKey"];
  listByUser: NotificationDao["listByUser"];
  markRead(userId: string, id: string, at: number): Promise<boolean>;
  deliveriesOf: DeliveryDao["listFor"];

  channels: ChannelDao["list"];
  channel: ChannelDao["get"];
  setChannel(row: ChannelRow): Promise<void>;
  removeChannel(userId: string, kind: ChannelRow["kind"]): Promise<boolean>;
  addTelegramLink(code: string, userId: string, expiresAt: number): Promise<void>;
  consumeTelegramLink: TelegramLinkDao["consume"];

  // Delivery workers (spec/tla/Outbox.tla, Fenced).
  due: DeliveryDao["due"];
  delivery: DeliveryDao["get"];
  claim: DeliveryDao["claim"];
  beginSend(notificationId: string, channel: Channel, token: number, sendDeadline: number): Promise<boolean>;
  markSent(notificationId: string, channel: Channel, token: number): Promise<boolean>;
  markFailed(notificationId: string, channel: Channel, token: number, error: string, nextAt: number, maxAttempts: number): Promise<boolean>;
}

class Notifications implements NotificationRepository {
  private readonly notifications: NotificationDao;
  private readonly deliveries: DeliveryDao;
  private readonly channelDao: ChannelDao;
  private readonly links: TelegramLinkDao;

  constructor(private readonly db: SqlDb) {
    this.notifications = newNotificationDao(db);
    this.deliveries = newDeliveryDao(db);
    this.channelDao = newChannelDao(db);
    this.links = newTelegramLinkDao(db);
  }

  async record(n: NewNotification, channels: readonly Channel[], now: number): Promise<void> {
    await this.db.batch([this.notifications.upsert(n), ...channels.map((c) => this.deliveries.insert(n.id, c, now))]);
  }

  get: NotificationDao["get"] = (userId, id) => this.notifications.get(userId, id);
  getForDelivery: NotificationDao["getForDelivery"] = (id) => this.notifications.getForDelivery(id);
  listByKey: NotificationDao["listByKey"] = (keyId, since, limit) => this.notifications.listByKey(keyId, since, limit);
  listByUser: NotificationDao["listByUser"] = (userId, since, limit) => this.notifications.listByUser(userId, since, limit);
  deliveriesOf: DeliveryDao["listFor"] = (id) => this.deliveries.listFor(id);

  async markRead(userId: string, id: string, at: number): Promise<boolean> {
    return (await this.notifications.markRead(userId, id, at).run()).meta.changes === 1;
  }

  channels: ChannelDao["list"] = (userId) => this.channelDao.list(userId);
  channel: ChannelDao["get"] = (userId, kind) => this.channelDao.get(userId, kind);

  async setChannel(row: ChannelRow): Promise<void> {
    await this.channelDao.upsert(row).run();
  }

  async removeChannel(userId: string, kind: ChannelRow["kind"]): Promise<boolean> {
    return (await this.channelDao.remove(userId, kind).run()).meta.changes === 1;
  }

  async addTelegramLink(code: string, userId: string, expiresAt: number): Promise<void> {
    await this.links.insert(code, userId, expiresAt).run();
  }

  consumeTelegramLink: TelegramLinkDao["consume"] = (code, now) => this.links.consume(code, now);

  due: DeliveryDao["due"] = (now, limit) => this.deliveries.due(now, limit);
  delivery: DeliveryDao["get"] = (id, channel) => this.deliveries.get(id, channel);
  claim: DeliveryDao["claim"] = (id, channel, holder, now, leaseUntil) => this.deliveries.claim(id, channel, holder, now, leaseUntil);

  async beginSend(notificationId: string, channel: Channel, token: number, sendDeadline: number): Promise<boolean> {
    return (await this.deliveries.beginSend(notificationId, channel, token, sendDeadline).run()).meta.changes === 1;
  }

  async markSent(notificationId: string, channel: Channel, token: number): Promise<boolean> {
    return (await this.deliveries.markSent(notificationId, channel, token).run()).meta.changes === 1;
  }

  async markFailed(notificationId: string, channel: Channel, token: number, error: string, nextAt: number, maxAttempts: number): Promise<boolean> {
    return (await this.deliveries.markFailed(notificationId, channel, token, error, nextAt, maxAttempts).run()).meta.changes === 1;
  }
}

export const newNotificationRepository = (db: SqlDb): NotificationRepository => new Notifications(db);
