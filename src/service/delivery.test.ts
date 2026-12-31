import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { fixedClock } from "../platform/clock.js";
import { newWebhookSender, signWebhook, type FetchFn, type Sender } from "../platform/senders.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newNotificationRepository, type NotificationRepository } from "../repository/notifications.js";
import { backoffMs, LEASE_MS, MAX_ATTEMPTS, newDeliveryService, SEND_TIMEOUT_MS } from "./delivery.js";

// MN-NT-2 under any interleaving of delivery workers (spec/tla/Outbox.tla, Fenced): workers
// race on one delivery, the clock jumps past leases while sends are in flight, and a send that
// is still in flight at its deadline is cut off, as AbortSignal.timeout does.

let db: TestDb;
let repo: NotificationRepository;
const USER = "usr_aaaaaaaaaa";
const ID = "ntf_aaaaaaaaaa";

beforeEach(async () => {
  db = sqliteDb();
  repo = newNotificationRepository(db);
  await newAccountRepository(db).createUserWithKey({ id: USER, walletPubkey: null, createdAt: 0 }, { id: "key_aaaaaaaaaa", userId: USER, keyHash: "h".repeat(64), label: "k", createdAt: 0, revokedAt: null, expiresAt: null });
  await repo.setChannel({ userId: USER, kind: "webhook", target: "https://hooks.example.org/x", secret: "whsec_test", minSeverity: "info", createdAt: 0 });
  await repo.record({ id: ID, userId: USER, keyId: null, source: "system", agentName: null, severity: "info", title: "t", body: "b", linksJson: "{}", dedupeKey: null, createdAt: 0 }, ["webhook"], 0);
});
afterEach(() => db.close());

describe("delivery workers (MN-NT-2)", () => {
  it("never send again after a delivery is recorded sent, under any interleaving", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: 2, max: 4 }), fc.array(fc.constantFrom(LEASE_MS + 1, SEND_TIMEOUT_MS + 1, 1_000), { maxLength: 4 }), async (s, workers, jumps) => {
        await db.batch([db.prepare("UPDATE deliveries SET status = 'pending', attempts = 0, token = 0, holder = NULL, lease_until = NULL, next_at = 0")]);
        const clock = fixedClock(10);
        const receipts: { id: string; afterSent: boolean }[] = [];
        let sentRecorded = false;
        const markSent: NotificationRepository["markSent"] = async (id, ch, token) => {
          const ok = await repo.markSent(id, ch, token);
          if (ok) sentRecorded = true;
          return ok;
        };
        // The real repository with markSent observed, and every call a scheduling point: a D1
        // query takes time, and other workers and the clock move while it is in flight.
        const watched = new Proxy(repo, {
          get: (target, prop): unknown => {
            const v: unknown = prop === "markSent" ? markSent : Reflect.get(target, prop);
            if (typeof v !== "function") return v;
            return async (...args: unknown[]): Promise<unknown> => {
              await s.schedule(Promise.resolve(), `db ${String(prop)}`);
              const out: unknown = await Reflect.apply(v, target, args);
              return out;
            };
          },
        });
        const sender: Sender = {
          send: async (_t, message, deadline) => {
            await s.schedule(Promise.resolve(), "in flight");
            if (clock.now() > deadline) throw new Error("timed out"); // cut off at the deadline
            receipts.push({ id: message.id, afterSent: sentRecorded });
          },
        };
        const service = newDeliveryService({ notifications: watched, senders: { webhook: sender }, queue: null, clock });
        const tasks: Promise<unknown>[] = [];
        for (let w = 0; w < workers; w += 1) tasks.push(s.schedule(Promise.resolve(), `worker ${w}`).then(() => service.deliver({ notification_id: ID, channel: "webhook" }, `w${w}`)));
        for (const ms of jumps) tasks.push(s.schedule(Promise.resolve(), `clock +${ms}`).then(() => clock.advance(ms)));
        await s.waitFor(Promise.all(tasks));
        // A late worker after everything settled: a recorded delivery is never sent again.
        await s.waitFor(service.deliver({ notification_id: ID, channel: "webhook" }, "late"));
        clock.advance(LEASE_MS * 10);
        await s.waitFor(service.deliver({ notification_id: ID, channel: "webhook" }, "later"));
        expect(receipts.filter((r) => r.afterSent)).toEqual([]);
        expect(receipts.every((r) => r.id === ID)).toBe(true);
        const row = await repo.delivery(ID, "webhook");
        if (sentRecorded) expect(row?.status).toBe("sent");
      }),
      { numRuns: 200 },
    );
  });

  // The TLA+ counterexample for an unfenced or untimed design: A is mid-send when its lease
  // runs out; B claims, sends and records sent; then A's send would land after "sent".
  it("cuts off a send that outlives its lease, so a takeover cannot be followed by a late copy", async () => {
    const clock = fixedClock(10);
    const receipts: string[] = [];
    let releaseA: () => void = () => undefined;
    const slow: Sender = {
      send: async (_t, m, deadline) => {
        await new Promise<void>((resolve) => (releaseA = resolve));
        if (clock.now() > deadline) throw new Error("timed out");
        receipts.push(`A ${m.id}`);
      },
    };
    const fast: Sender = {
      send: (_t, m) => {
        receipts.push(`B ${m.id}`);
        return Promise.resolve();
      },
    };
    const a = newDeliveryService({ notifications: repo, senders: { webhook: slow }, queue: null, clock });
    const b = newDeliveryService({ notifications: repo, senders: { webhook: fast }, queue: null, clock });
    const job = { notification_id: ID, channel: "webhook" as const };
    const first = a.deliver(job, "A");
    for (let i = 0; i < 20 && (await repo.delivery(ID, "webhook"))?.status !== "sending"; i += 1) await Promise.resolve();
    expect((await repo.delivery(ID, "webhook"))?.status).toBe("sending");
    clock.advance(LEASE_MS + 1);
    expect(await b.deliver(job, "B")).toEqual({ kind: "sent" });
    releaseA();
    expect(await first).toEqual({ kind: "skipped" });
    expect(receipts).toEqual([`B ${ID}`]);
    expect((await repo.delivery(ID, "webhook"))?.status).toBe("sent");
  });

  it("retries with backoff and gives up after the last attempt", async () => {
    const clock = fixedClock(10);
    const failing: Sender = { send: () => Promise.reject(new Error("bad gateway from https://hooks.example.org/x?token=abc")) };
    const service = newDeliveryService({ notifications: repo, senders: { webhook: failing }, queue: null, clock });
    const job = { notification_id: ID, channel: "webhook" as const };
    for (let attempt = 0; attempt < MAX_ATTEMPTS - 1; attempt += 1) {
      expect(await service.deliver(job, "w")).toEqual({ kind: "retry", afterMs: backoffMs(attempt) });
      // Too early: not claimable yet, so the queue is told to come back.
      expect((await service.deliver(job, "w")).kind).toBe("retry");
      clock.advance(backoffMs(attempt));
    }
    expect((await service.deliver(job, "w")).kind).toBe("failed");
    const row = await repo.delivery(ID, "webhook");
    expect([row?.status, row?.attempts]).toEqual(["failed", MAX_ATTEMPTS]);
    expect(row?.lastError).toBe("bad gateway from <url>");
    expect([backoffMs(0), backoffMs(1), backoffMs(4), backoffMs(5)]).toEqual([5_000, 10_000, 80_000, 120_000]);
  });

  it("sweeps abandoned and due deliveries back to the queue", async () => {
    const clock = fixedClock(10);
    const queued: unknown[] = [];
    const service = newDeliveryService({ notifications: repo, senders: {}, queue: { send: (j) => Promise.resolve(void queued.push(...j)) }, clock });
    expect(await service.sweep("cron")).toBe(1);
    expect(queued).toEqual([{ notification_id: ID, channel: "webhook" }]);
    // Claimed by a worker that then died: due again once its lease runs out.
    expect(await repo.claim(ID, "webhook", "dead", clock.now(), clock.now() + LEASE_MS)).toBe(1);
    expect(await service.sweep("cron")).toBe(0);
    clock.advance(LEASE_MS);
    expect(await service.sweep("cron")).toBe(1);
  });
});

describe("webhook sender (MN-NT-5)", () => {
  it("signs every body with HMAC-SHA256 and refuses to send without a secret", async () => {
    const calls: { headers: Record<string, string>; body: string }[] = [];
    const fetchFn: FetchFn = (_url, init) => {
      calls.push({ headers: init.headers, body: init.body });
      return Promise.resolve({ ok: true, status: 200 });
    };
    const sender = newWebhookSender(fetchFn, () => 0);
    const message = { id: ID, severity: "info", title: "t", body: "b", label: null, links: {}, created_at: 0, count: 1 };
    await sender.send({ target: "https://hooks.example.org/x", secret: "whsec_k" }, message, 10_000);
    const call = calls[0];
    expect(call?.headers["X-Cognis-Signature"]).toBe(`sha256=${await signWebhook("whsec_k", call?.body ?? "")}`);
    expect(call?.headers["X-Cognis-Notification-Id"]).toBe(ID);
    expect(call?.body).toContain(ID);
    // Known HMAC-SHA256 vector (RFC 4231 test case 2).
    expect(await signWebhook("Jefe", "what do ya want for nothing?")).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    await expect(sender.send({ target: "https://hooks.example.org/x", secret: null }, message, 10_000)).rejects.toThrow("unsigned");
    await expect(sender.send({ target: "https://hooks.example.org/x", secret: "" }, message, 10_000)).rejects.toThrow("unsigned");
    expect(calls).toHaveLength(1);
  });
});
