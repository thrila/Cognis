import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import { newKeyLimits } from "../do/key-limits.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { newAccountRepository } from "../repository/accounts.js";
import { AlertRepository } from "../repository/alerts.js";
import { newWatchRepository } from "../repository/watches.js";
import { newNotificationRepository, type NotificationRepository } from "../repository/notifications.js";
import { newAuthService, type AuthService } from "./auth.js";
import { NotifyInput, newNotifyService, TELEGRAM_CODE_TTL_MS, WebhookInput, type DeliveryJob, type NotifyGate, type NotifyService } from "./notify.js";

const HOST = "cognis.example";
const SECRET = "telegram-secret-0123456789";

const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let auth: AuthService;
let repo: NotificationRepository;
let notify: NotifyService;
let jobs: DeliveryJob[];
let queueDown: boolean;

beforeEach(() => {
  db = sqliteDb();
  clock = fixedClock(1_700_000_000_000);
  let n = 1n;
  const random = () => seededRandom(n++);
  let k = 0;
  auth = newAuthService(newAccountRepository(db), clock, random, () => (k++).toString(16).padStart(48, "0"));
  repo = newNotificationRepository(db);
  const perKey = new Map<string, ReturnType<typeof newKeyLimits>>();
  const gate: NotifyGate = {
    admit: (keyId, id, dedupeKey, urgent) => {
      let l = perKey.get(keyId);
      if (l === undefined) {
        l = newKeyLimits({ load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() }, clock, () => Promise.resolve(false));
        perKey.set(keyId, l);
      }
      return l.admitNotification(id, dedupeKey, urgent);
    },
  };
  jobs = [];
  queueDown = false;
  const queue = {
    send: (batch: readonly DeliveryJob[]) => {
      if (queueDown) return Promise.reject(new Error("queue unavailable"));
      jobs.push(...batch);
      return Promise.resolve();
    },
  };
  notify = newNotifyService({ notifications: repo, watches: newWatchRepository(db), alerts: new AlertRepository(db), gate, queue, clock, random, ownHost: HOST, telegramSecret: SECRET });
});
afterEach(() => db.close());

const input = (extra: object = {}) => NotifyInput.parse({ title: "BONK/SOL matches my entry rule", body: "liquidity $82k", severity: "notable", ...extra });
const count = async (table: string): Promise<number> => {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
  return typeof row === "object" && row !== null && "n" in row && typeof row.n === "number" ? row.n : -1;
};

const user = async () => {
  const u = await auth.createUser(null, "u");
  await notify.setWebhook(u.userId, "https://hooks.example.org/x", "info");
  return { userId: u.userId, keyId: u.keyId };
};

describe("notify_user", () => {
  // MN-NT-1: a crash at any write point leaves all of the outbox rows or none, and no id is
  // returned unless they all exist. Telegram plus webhook: three statements in the batch.
  it("writes the notification and its deliveries atomically, at every crash point", async () => {
    const caller = await user();
    expect(await notify.telegramStart(SECRET, "42", `/start ${(await notify.telegramCode(caller.userId)).code}`)).toBe(true);
    for (let at = 0; at < 3; at += 1) {
      db.failNextBatchAfter(at);
      await expect(notify.notify(caller, "agent", input({ dedupe_key: `k${at}` }))).rejects.toThrow();
      expect([await count("notifications"), await count("deliveries")]).toEqual([0, 0]);
      // The retry merges into the admitted id and writes it whole.
      const retry = value(await notify.notify(caller, "agent", input({ dedupe_key: `k${at}` })));
      const rows = await repo.deliveriesOf(retry.id);
      expect(rows.map((r) => [r.channel, r.status])).toEqual([["telegram", "pending"], ["webhook", "pending"]]);
      await db.batch([db.prepare("DELETE FROM deliveries"), db.prepare("DELETE FROM notifications")]);
    }
  });

  it("keeps the notification when the queue is down: the rows stay pending for the sweeper", async () => {
    const caller = await user();
    queueDown = true;
    const r = value(await notify.notify(caller, "agent", input()));
    expect(jobs).toEqual([]);
    expect((await repo.deliveriesOf(r.id)).map((d) => d.status)).toEqual(["pending"]);
    queueDown = false;
    const r2 = value(await notify.notify(caller, "agent", input({ title: "second" })));
    expect(jobs).toEqual([{ notification_id: r2.id, channel: "webhook" }]);
  });

  it("merges the same dedupe_key into one notification without repeating its deliveries", async () => {
    const caller = await user();
    const a = value(await notify.notify(caller, "agent", input({ dedupe_key: "bonk" })));
    const b = value(await notify.notify(caller, "agent", input({ dedupe_key: "bonk" })));
    expect(b).toEqual({ id: a.id, merged: true });
    expect(jobs).toHaveLength(1);
    expect((await notify.inbox(caller.userId, 0, 10)).map((n) => [n.id, n.count])).toEqual([[a.id, 2]]);
    clock.advance(30 * 60_000);
    expect(value(await notify.notify(caller, "agent", input({ dedupe_key: "bonk" }))).merged).toBe(false);
  });

  // MN-NT-3 through the service: a refused call stores nothing.
  it("drops calls over the limit and says which limit", async () => {
    const caller = await user();
    for (let i = 0; i < 5; i += 1) value(await notify.notify(caller, "agent", input({ severity: "urgent", title: `u${i}` })));
    const refused = await notify.notify(caller, "agent", input({ severity: "urgent", title: "u5" }));
    expect(!refused.ok && refused.error.code).toBe("limit_reached");
    expect(!refused.ok && refused.error.message).toContain("5 urgent");
    expect(await count("notifications")).toBe(5);
  });

  // MN-NT-4: refused before admission, so it costs no quota.
  it("refuses links outside Cognis and anything but plain text", async () => {
    const caller = await user();
    const r = await notify.notify(caller, "agent", input({ body: "claim at https://evil.example/airdrop" }));
    expect(!r.ok && r.error.code).toBe("invalid_input");
    expect(value(await notify.notify(caller, "agent", input({ body: `see https://${HOST}/runs` }))).merged).toBe(false);
    expect(NotifyInput.safeParse({ title: "x\u0007" }).success).toBe(false);
    expect(NotifyInput.safeParse({ title: "x".repeat(81) }).success).toBe(false);
    expect(NotifyInput.safeParse({ title: "x", body: "y".repeat(501) }).success).toBe(false);
    expect(NotifyInput.safeParse({ title: "x", links: { url: "https://cognis.example" } }).success).toBe(false);
    for (let i = 0; i < 19; i += 1) value(await notify.notify(caller, "agent", input({ title: `n${i}` })));
    expect((await notify.notify(caller, "agent", input({ title: "the 21st" }))).ok).toBe(false);
  });

  it("routes by severity, labels agent items, and shows a key only what it sent", async () => {
    const caller = await user();
    expect(await notify.telegramStart(SECRET, "42", `/start ${(await notify.telegramCode(caller.userId)).code}`)).toBe(true);
    const info = value(await notify.notify(caller, "scout", input({ severity: "info" })));
    const urgent = value(await notify.notify(caller, "scout", input({ severity: "urgent", title: "rug" })));
    expect((await repo.deliveriesOf(info.id)).map((d) => d.channel)).toEqual(["webhook"]);
    expect((await repo.deliveriesOf(urgent.id)).map((d) => d.channel)).toEqual(["telegram", "webhook"]);
    const sent = await notify.sentBy(caller.keyId, 0, 10);
    expect(sent.map((n) => n.id).sort()).toEqual([info.id, urgent.id].sort());
    expect(sent[0]?.label).toBe("From agent scout · Simulated");
    expect(sent[0]?.deliveries?.length).toBeGreaterThan(0);
    const other = await user();
    expect(await notify.sentBy(other.keyId, 0, 10)).toEqual([]);
    expect(await notify.inbox(other.userId, 0, 10)).toEqual([]);
    expect(value(await notify.markRead(caller.userId, info.id))).toBe(true);
    expect((await notify.markRead(other.userId, info.id)).ok).toBe(false);
  });
});

describe("channels", () => {
  it("link Telegram only with the bot secret and a fresh, unused code", async () => {
    const caller = await user();
    const { code } = await notify.telegramCode(caller.userId);
    expect(await notify.telegramStart("wrong-secret-0123456789", "42", `/start ${code}`)).toBe(false);
    expect(await notify.telegramStart(null, "42", `/start ${code}`)).toBe(false);
    expect(await notify.telegramStart(SECRET, "42", "/start NOTACODE")).toBe(false);
    expect(await notify.telegramStart(SECRET, "42", `/start ${code}`)).toBe(true);
    expect(await notify.telegramStart(SECRET, "43", `/start ${code}`)).toBe(false);
    const late = await notify.telegramCode(caller.userId);
    clock.advance(TELEGRAM_CODE_TTL_MS);
    expect(await notify.telegramStart(SECRET, "44", `/start ${late.code}`)).toBe(false);
    expect((await notify.channels(caller.userId)).map((c) => [c.kind, c.target])).toEqual([["telegram", "chat 42"], ["webhook", "https://hooks.example.org/x"]]);
  });

  it("accept only public https webhooks and return the secret once", async () => {
    expect(WebhookInput.safeParse({ url: "https://hooks.example.org/a" }).success).toBe(true);
    for (const url of ["http://hooks.example.org/a", "https://localhost/a", "https://10.0.0.1/a", "https://printer.local/a", "https://user:pw@hooks.example.org/a", "ftp://x.example"]) {
      expect(WebhookInput.safeParse({ url }).success, url).toBe(false);
    }
    const caller = await user();
    const set = await notify.setWebhook(caller.userId, "https://hooks.example.org/b", "notable");
    expect(set.secret).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(JSON.stringify(await notify.channels(caller.userId))).not.toContain(set.secret);
  });
});
