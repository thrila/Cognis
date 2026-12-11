import type { Clock } from "../platform/clock.js";
import type { OutboundMessage, Sender } from "../platform/senders.js";
import type { Channel, NotificationRepository } from "../repository/notifications.js";
import type { DeliveryJob, DeliveryQueue } from "./notify.js";

// Delivery workers: spec/tla/Outbox.tla, the Fenced design. A worker claims the row (a lease
// and a new fencing token), starts the send only if it still holds that token and the send
// can finish before the lease ends, cuts the send off at that deadline, and records sent only
// with the same token. A worker that lost its lease can therefore neither start a send nor
// record one, and a lease never runs out while its live holder is mid-send (MN-NT-2).

export const LEASE_MS = 60_000;
export const SEND_TIMEOUT_MS = 20_000;
/** One first try plus 5 retries (SPEC.md: "retry failed deliveries 5 times"). */
export const MAX_ATTEMPTS = 6;

/** 5 s, 10 s, 20 s, 40 s, 80 s, then capped at 2 minutes. */
export const backoffMs = (attempt: number): number => Math.min(120_000, 5_000 * 2 ** Math.max(0, attempt));

export type DeliveryOutcome =
  | { kind: "sent" }
  /** Someone else holds it, it is already done, or it was taken over mid-way. */
  | { kind: "skipped" }
  | { kind: "retry"; afterMs: number }
  | { kind: "failed"; error: string };

export interface DeliveryService {
  deliver(job: DeliveryJob, worker: string): Promise<DeliveryOutcome>;
  /** The cron sweeper: hands every due or abandoned delivery back to the queue (or delivers it). */
  sweep(worker: string): Promise<number>;
}

export interface DeliveryDeps {
  notifications: NotificationRepository;
  senders: Partial<Record<Channel, Sender>>;
  queue: DeliveryQueue | null;
  clock: Clock;
}

/** Never store a bot token or a URL's secrets in last_error. */
const redact = (text: string): string => text.replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, "bot<redacted>").replace(/https?:\/\/\S+/g, "<url>").slice(0, 300);

class Delivery implements DeliveryService {
  constructor(private readonly d: DeliveryDeps) {}

  async deliver(job: DeliveryJob, worker: string): Promise<DeliveryOutcome> {
    const { notification_id: id, channel } = job;
    const repo = this.d.notifications;
    const now = this.d.clock.now();
    const token = await repo.claim(id, channel, worker, now, now + LEASE_MS);
    if (token === null) {
      const row = await repo.delivery(id, channel);
      // Queued early (before its backoff ended): come back when it is due.
      return row?.status === "pending" && row.nextAt > now ? { kind: "retry", afterMs: row.nextAt - now } : { kind: "skipped" };
    }
    const giveUp = async (error: string): Promise<DeliveryOutcome> => {
      await repo.markFailed(id, channel, token, error, now, 1);
      return { kind: "failed", error };
    };
    const n = await repo.getForDelivery(id);
    if (n === null) return giveUp("notification missing");
    const target = await repo.channel(n.userId, channel);
    const sender = this.d.senders[channel];
    if (target === null) return giveUp(`the user removed the ${channel} channel`);
    if (sender === undefined) return giveUp(`${channel} is not configured on this server`);

    const deadline = this.d.clock.now() + SEND_TIMEOUT_MS;
    if (!(await repo.beginSend(id, channel, token, deadline))) return { kind: "skipped" };
    const message: OutboundMessage = {
      id: n.id,
      severity: n.severity,
      title: n.title,
      body: n.body,
      label: n.source === "agent" ? `From agent ${n.agentName ?? "unknown"} · Simulated` : null,
      links: JSON.parse(n.linksJson),
      created_at: n.createdAt,
      count: n.count,
    };
    try {
      await sender.send({ target: target.target, secret: target.secret }, message, deadline);
    } catch (e) {
      const row = await repo.delivery(id, channel);
      const attempt = row?.attempts ?? 0;
      const error = redact(e instanceof Error ? e.message : "send failed");
      const nextAt = this.d.clock.now() + backoffMs(attempt);
      if (!(await repo.markFailed(id, channel, token, error, nextAt, MAX_ATTEMPTS))) return { kind: "skipped" };
      return attempt + 1 >= MAX_ATTEMPTS ? { kind: "failed", error } : { kind: "retry", afterMs: nextAt - this.d.clock.now() };
    }
    return (await repo.markSent(id, channel, token)) ? { kind: "sent" } : { kind: "skipped" };
  }

  async sweep(worker: string): Promise<number> {
    const due = await this.d.notifications.due(this.d.clock.now(), 100);
    const jobs = due.map((r) => ({ notification_id: r.notificationId, channel: r.channel }));
    if (jobs.length === 0) return 0;
    if (this.d.queue !== null) await this.d.queue.send(jobs);
    else for (const j of jobs) await this.deliver(j, worker);
    return jobs.length;
  }
}

export const newDeliveryService = (deps: DeliveryDeps): DeliveryService => new Delivery(deps);
