import { z } from "zod";
import { foreignLinks, SEVERITIES, type AdmitOutcome, type Severity } from "../core/notify.js";
import type { Random } from "../core/random.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { idSchema, newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { randomHex } from "../platform/entropy.js";
import type { Channel, ChannelRow, DeliveryRow, NotificationRepository, NotificationRow } from "../repository/notifications.js";
import type { AlertRepository } from "../repository/alerts.js";
import type { WatchRepository } from "../repository/watches.js";

// notify_user and the user's notification settings (SPEC.md "Notifications and watches").
// The order matters for MN-NT-1: admit (rate limits, dedupe) -> one atomic outbox write ->
// return the id -> hand the deliveries to the queue. If the queue hand-off fails, the sweeper
// finds the pending rows; the id is never returned before the rows exist.

/** The per-key admission decision, made in the KeyLimits Durable Object (MN-NT-3). */
export interface NotifyGate {
  admit(keyId: string, id: string, dedupeKey: string | null, urgent: boolean): Promise<AdmitOutcome>;
}

export interface DeliveryJob {
  notification_id: string;
  channel: Channel;
}

/** Cloudflare Queue producer. At-least-once; the workers' fencing makes that safe. */
export interface DeliveryQueue {
  send(jobs: readonly DeliveryJob[]): Promise<void>;
}

/** Plain text: no control characters except tab and newline. */
const isPlain = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (!(c === 9 || c === 10 || (c >= 32 && c !== 127))) return false;
  }
  return true;
};
const plain = (max: number) => z.string().max(max).refine(isPlain, "plain text only");

export const NotifyInput = z.strictObject({
  title: plain(80).min(1),
  body: plain(500).default(""),
  severity: z.enum(SEVERITIES).default("info"),
  links: z
    .strictObject({
      run: idSchema("run").optional(),
      strategy: idSchema("strat").optional(),
      pool: z
        .string()
        .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "a pool address")
        .optional(),
      /** A Garuda market, such as SOL. */
      market: z
        .string()
        .regex(/^[A-Z0-9]{1,16}$/, "a market symbol")
        .optional(),
    })
    .default({}),
  dedupe_key: z.string().min(1).max(200).optional(),
});
export type NotifyInput = z.output<typeof NotifyInput>;

export const WebhookInput = z.strictObject({
  url: z
    .url({ protocol: /^https$/, hostname: z.regexes.domain })
    .max(500)
    .refine((u) => {
      const url = new URL(u);
      return url.username === "" && url.password === "" && !/(^|\.)(localhost|local|internal|lan|home|arpa)$/i.test(url.hostname);
    }, "a public https URL without credentials"),
  min_severity: z.enum(SEVERITIES).default("info"),
});

export interface NotificationView {
  id: string;
  source: NotificationRow["source"];
  agent: string | null;
  severity: Severity;
  title: string;
  body: string;
  links: unknown;
  count: number;
  created_at: number;
  read: boolean;
  /** Agent-sent items are labelled: they describe simulated results. */
  label: string | null;
  deliveries?: { channel: Channel; status: DeliveryRow["status"]; attempts: number; last_error: string | null }[];
}

export interface NotifyService {
  notify(caller: { userId: string; keyId: string }, agent: string, input: NotifyInput): Promise<Result<{ id: string; merged: boolean }>>;
  /** Cognis's own events (run finished, findings published): not rate limited, never agent text. */
  system(userId: string, n: { source: "system" | "run" | "watch"; severity: Severity; title: string; body: string; links: NotifyInput["links"] }): Promise<string>;
  /**
   * A watch fired at (tape, tick): claims the firing and writes its notification in one batch.
   * Returns the notification id, or null when the watch was not claimable (cooling down,
   * expired, deleted, or already fired on this tick by another evaluator).
   */
  fromWatch(w: { id: string; userId: string; severity: Severity }, tape: string, tick: number, n: { title: string; body: string; links: NotifyInput["links"] }): Promise<string | null>;
  /** The same for a market pattern alert and the bar it is told of (MN-AL-2, MN-AL-3). `seen` is the newest bar judged. */
  fromAlert(a: { id: string; userId: string; severity: Severity; cooldownMs: number }, bar: number, seen: number, n: { title: string; body: string; links: NotifyInput["links"] }): Promise<string | null>;
  /** list_notifications: what this key has sent, with delivery status. */
  sentBy(keyId: string, since: number, limit: number): Promise<NotificationView[]>;
  inbox(userId: string, since: number, limit: number): Promise<NotificationView[]>;
  markRead(userId: string, id: string): Promise<Result<true>>;
  channels(userId: string): Promise<{ kind: ChannelRow["kind"]; target: string; min_severity: Severity }[]>;
  /** The signing secret is returned once, here. */
  setWebhook(userId: string, url: string, minSeverity: Severity): Promise<{ secret: string; header: string }>;
  telegramCode(userId: string): Promise<{ code: string; expires_at: number; send: string }>;
  /** From the bot webhook: "/start CODE" in a chat links that chat. Checks the webhook secret. */
  telegramStart(secretHeader: string | null, chatId: string, text: string): Promise<boolean>;
  removeChannel(userId: string, kind: ChannelRow["kind"]): Promise<Result<true>>;
}

export interface NotifyDeps {
  notifications: NotificationRepository;
  watches: Pick<WatchRepository, "fire">;
  alerts: Pick<AlertRepository, "fire">;
  gate: NotifyGate;
  queue: DeliveryQueue | null;
  clock: Clock;
  random: () => Random;
  /** Cognis's own host: the only one agent text may link to (MN-NT-4). */
  ownHost: string;
  /** Telegram's X-Telegram-Bot-Api-Secret-Token for our bot webhook; null disables linking. */
  telegramSecret: string | null;
}

/** Compares without stopping at the first difference. */
const sameText = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

const RANK: Record<Severity, number> = { info: 0, notable: 1, urgent: 2 };
export const TELEGRAM_CODE_TTL_MS = 10 * 60_000;
export const SIGNATURE_HEADER = "X-Cognis-Signature";

class Notify implements NotifyService {
  constructor(private readonly d: NotifyDeps) {}

  private async route(userId: string, severity: Severity): Promise<Channel[]> {
    return (await this.d.notifications.channels(userId)).filter((c) => RANK[severity] >= RANK[c.minSeverity]).map((c) => c.kind);
  }

  private async handOff(id: string, channels: readonly Channel[]): Promise<void> {
    if (this.d.queue === null || channels.length === 0) return;
    try {
      await this.d.queue.send(channels.map((channel) => ({ notification_id: id, channel })));
    } catch (e) {
      // Not lost: the rows are pending and the sweeper enqueues them (MN-NT-1).
      console.error(`queue hand-off failed for ${id}: ${e instanceof Error ? e.message.slice(0, 200) : "unknown"}`);
    }
  }

  async notify(caller: { userId: string; keyId: string }, agent: string, input: NotifyInput): Promise<Result<{ id: string; merged: boolean }>> {
    const foreign = foreignLinks(`${input.title}\n${input.body}`, this.d.ownHost);
    if (foreign.length > 0) {
      return fail(appError("invalid_input", `notifications may only link to ${this.d.ownHost}; found ${foreign.slice(0, 3).join(", ")}`, { path: "body", fix: "use links: {run, pool, strategy} instead" }));
    }
    const admitted = await this.d.gate.admit(caller.keyId, newId("ntf", this.d.random()), input.dedupe_key ?? null, input.severity === "urgent");
    if (admitted.kind === "rate_limit") {
      const what = admitted.limit === "hourly" ? "20 notifications an hour" : "5 urgent notifications an hour";
      return fail(appError("limit_reached", `this key has reached ${what}; the notification was dropped`, { fix: `try again after ${new Date(admitted.retryAt).toISOString()}` }));
    }
    const now = this.d.clock.now();
    const channels = await this.route(caller.userId, input.severity);
    // A merge writes the same id again: the count goes up and no delivery is repeated. If the
    // first write never landed (a crash after admission), this write creates it (MN-NT-1).
    await this.d.notifications.record(
      {
        id: admitted.id,
        userId: caller.userId,
        keyId: caller.keyId,
        source: "agent",
        agentName: agent.slice(0, 80),
        severity: input.severity,
        title: input.title,
        body: input.body,
        linksJson: JSON.stringify(input.links),
        dedupeKey: input.dedupe_key ?? null,
        createdAt: now,
      },
      channels,
      now,
    );
    if (admitted.kind === "new") await this.handOff(admitted.id, channels);
    return ok({ id: admitted.id, merged: admitted.kind === "merged" });
  }

  async system(userId: string, n: { source: "system" | "run" | "watch"; severity: Severity; title: string; body: string; links: NotifyInput["links"] }): Promise<string> {
    const id = newId("ntf", this.d.random());
    const now = this.d.clock.now();
    const channels = await this.route(userId, n.severity);
    await this.d.notifications.record(
      { id, userId, keyId: null, source: n.source, agentName: null, severity: n.severity, title: n.title.slice(0, 80), body: n.body.slice(0, 500), linksJson: JSON.stringify(n.links), dedupeKey: null, createdAt: now },
      channels,
      now,
    );
    await this.handOff(id, channels);
    return id;
  }

  async fromWatch(w: { id: string; userId: string; severity: Severity }, tape: string, tick: number, n: { title: string; body: string; links: NotifyInput["links"] }): Promise<string | null> {
    const id = newId("ntf", this.d.random());
    const now = this.d.clock.now();
    const channels = await this.route(w.userId, w.severity);
    const row = { id, userId: w.userId, keyId: null, source: "watch" as const, agentName: null, severity: w.severity, title: n.title.slice(0, 80), body: n.body.slice(0, 500), linksJson: JSON.stringify(n.links), dedupeKey: null, createdAt: now };
    if (!(await this.d.watches.fire(w.id, tape, tick, row, channels))) return null;
    await this.handOff(id, channels);
    return id;
  }

  async fromAlert(a: { id: string; userId: string; severity: Severity; cooldownMs: number }, bar: number, seen: number, n: { title: string; body: string; links: NotifyInput["links"] }): Promise<string | null> {
    const id = newId("ntf", this.d.random());
    const now = this.d.clock.now();
    const channels = await this.route(a.userId, a.severity);
    const row = { id, userId: a.userId, keyId: null, source: "watch" as const, agentName: null, severity: a.severity, title: n.title.slice(0, 80), body: n.body.slice(0, 500), linksJson: JSON.stringify(n.links), dedupeKey: null, createdAt: now };
    if (!(await this.d.alerts.fire(a.id, bar, seen, a.cooldownMs, row, channels))) return null;
    await this.handOff(id, channels);
    return id;
  }

  private view(n: NotificationRow, deliveries?: DeliveryRow[]): NotificationView {
    const links: unknown = JSON.parse(n.linksJson);
    return {
      id: n.id,
      source: n.source,
      agent: n.agentName,
      severity: n.severity,
      title: n.title,
      body: n.body,
      links,
      count: n.count,
      created_at: n.createdAt,
      read: n.readAt !== null,
      label: n.source === "agent" ? `From agent ${n.agentName ?? "unknown"} · Simulated` : null,
      ...(deliveries === undefined ? {} : { deliveries: deliveries.map((d) => ({ channel: d.channel, status: d.status, attempts: d.attempts, last_error: d.lastError })) }),
    };
  }

  async sentBy(keyId: string, since: number, limit: number): Promise<NotificationView[]> {
    const rows = await this.d.notifications.listByKey(keyId, since, limit);
    return Promise.all(rows.map(async (n) => this.view(n, await this.d.notifications.deliveriesOf(n.id))));
  }

  async inbox(userId: string, since: number, limit: number): Promise<NotificationView[]> {
    return (await this.d.notifications.listByUser(userId, since, limit)).map((n) => this.view(n));
  }

  async markRead(userId: string, id: string): Promise<Result<true>> {
    if (await this.d.notifications.markRead(userId, id, this.d.clock.now())) return ok(true);
    return (await this.d.notifications.get(userId, id)) === null ? fail(appError("not_found", `no notification ${id}`)) : ok(true);
  }

  async channels(userId: string) {
    return (await this.d.notifications.channels(userId)).map((c) => ({ kind: c.kind, target: c.kind === "webhook" ? c.target : c.kind === "push" ? "your devices" : `chat ${c.target}`, min_severity: c.minSeverity }));
  }

  async setWebhook(userId: string, url: string, minSeverity: Severity): Promise<{ secret: string; header: string }> {
    const secret = `whsec_${randomHex(24)}`;
    await this.d.notifications.setChannel({ userId, kind: "webhook", target: url, secret, minSeverity, createdAt: this.d.clock.now() });
    return { secret, header: `${SIGNATURE_HEADER}: sha256=<hex HMAC-SHA256 of the raw body with this secret>` };
  }

  async telegramCode(userId: string): Promise<{ code: string; expires_at: number; send: string }> {
    const code = randomHex(8).toUpperCase();
    const expiresAt = this.d.clock.now() + TELEGRAM_CODE_TTL_MS;
    await this.d.notifications.addTelegramLink(code, userId, expiresAt);
    return { code, expires_at: expiresAt, send: `/start ${code}` };
  }

  async telegramStart(secretHeader: string | null, chatId: string, text: string): Promise<boolean> {
    if (this.d.telegramSecret === null || secretHeader === null || !sameText(secretHeader, this.d.telegramSecret)) return false;
    const m = /^\/start(?:@\w+)? ([0-9A-F]{16})$/.exec(text.trim());
    const code = m?.[1];
    if (code === undefined || !/^-?[0-9]{1,20}$/.test(chatId)) return false;
    const userId = await this.d.notifications.consumeTelegramLink(code, this.d.clock.now());
    if (userId === null) return false;
    await this.d.notifications.setChannel({ userId, kind: "telegram", target: chatId, secret: null, minSeverity: "notable", createdAt: this.d.clock.now() });
    return true;
  }

  async removeChannel(userId: string, kind: ChannelRow["kind"]): Promise<Result<true>> {
    return (await this.d.notifications.removeChannel(userId, kind)) ? ok(true) : fail(appError("not_found", `no ${kind} channel`));
  }
}

export const newNotifyService = (deps: NotifyDeps): NotifyService => new Notify(deps);
