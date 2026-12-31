import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tapeArb } from "../../test/fixtures.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import type { TapeFrame } from "../core/tape.js";
import { MAX_WATCHES_PER_USER } from "../core/watch.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newNotificationRepository, type NotificationRepository } from "../repository/notifications.js";
import { newWatchRepository, type WatchRepository } from "../repository/watches.js";
import { newNotifyService } from "./notify.js";
import { newWatchService, WatchInput, type WatchService } from "./watches.js";

// Watches over SQLite: a firing writes the watch's claim, its notification and its deliveries
// together or not at all, fires at most once per tick however many evaluators race, and stays
// quiet for its cooldown.

const USER = "usr_aaaaaaaaaa";
const TAPE = "tape_aaaaaaaaaa";
const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const code = <T>(r: Result<T>): string => (r.ok ? "ok" : r.error.code);

let db: TestDb;
let repo: NotificationRepository;
let watchRepo: WatchRepository;
let clock: ReturnType<typeof fixedClock>;
let watches: WatchService;
let jobs: unknown[];
const frames: TapeFrame[] = fc.sample(tapeArb, { seed: 11, numRuns: 1 })[0] ?? [];

const serviceOver = (w: Pick<WatchRepository, "fire">): WatchService => {
  let n = 1n;
  const random = () => seededRandom(n++);
  const notify = newNotifyService({
    notifications: repo,
    watches: w,
    alerts: { fire: () => Promise.reject(new Error("not used")) },
    gate: { admit: () => Promise.reject(new Error("not used")) },
    queue: { send: (j) => Promise.resolve(void jobs.push(...j)) },
    clock,
    random,
    ownHost: "cognis.example",
    telegramSecret: null,
  });
  return newWatchService({ watches: watchRepo, notify, clock, random: () => seededRandom(n++) });
};

beforeEach(async () => {
  db = sqliteDb();
  repo = newNotificationRepository(db);
  watchRepo = newWatchRepository(db);
  clock = fixedClock(1_700_000_000_000);
  jobs = [];
  await newAccountRepository(db).createUserWithKey({ id: USER, walletPubkey: null, createdAt: 0 }, { id: "key_aaaaaaaaaa", userId: USER, keyHash: "h".repeat(64), label: "k", createdAt: 0, revokedAt: null, expiresAt: null });
  await repo.setChannel({ userId: USER, kind: "webhook", target: "https://hooks.example.org/x", secret: "whsec_test", minSeverity: "info", createdAt: 0 });
  watches = serviceOver(watchRepo);
});
afterEach(() => db.close());

/** Holds on every pool with any liquidity, so it fires whenever it is allowed to. */
const always = (extra: object = {}) =>
  WatchInput.parse({ name: "any liquidity", universe: { max_pools: 2 }, conditions: { any: [{ metric: "liquidity_usd", op: ">", value: 0 }] }, cooldown_ticks: 3, severity: "notable", ...extra });

const count = async (table: string): Promise<number> => {
  const row: unknown = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
  return typeof row === "object" && row !== null && "n" in row && typeof row.n === "number" ? row.n : -1;
};

describe("watches", () => {
  it("fire on a tick where the conditions hold, notify through the user's channels, then stay quiet for the cooldown", async () => {
    const w = value(await watches.create(USER, always()));
    const fired: number[] = [];
    for (let i = 0; i < 10; i += 1) if ((await watches.onTick(TAPE, frames, i)) === 1) fired.push(i);
    expect(fired).toEqual([0, 4, 8]);
    const inbox = await repo.listByUser(USER, 0, 50);
    expect(inbox).toHaveLength(3);
    expect(inbox.every((n) => n.source === "watch" && n.severity === "notable" && n.body.includes(w.id))).toBe(true);
    expect(await count("deliveries")).toBe(3);
    expect(jobs).toHaveLength(3);
    expect((await watches.list(USER))[0]?.last_fired).toEqual({ tape: TAPE, tick: frames[8]?.tick, at: clock.now() });
    // A new tape starts its own tick count: the cooldown from the old tape does not carry over.
    expect(await watches.onTick("tape_bbbbbbbbbb", frames, 0)).toBe(1);
  });

  it("do not fire when the conditions do not hold, after expiry, or after deletion", async () => {
    value(await watches.create(USER, always({ conditions: { any: [{ metric: "liquidity_usd", op: "<", value: 0 }] } })));
    expect(await watches.onTick(TAPE, frames, 0)).toBe(0);
    const expiring = value(await watches.create(USER, always({ expires_at: clock.now() + 1_000 })));
    clock.advance(1_000);
    expect(await watches.onTick(TAPE, frames, 1)).toBe(0);
    expect(code(await watches.create(USER, always({ expires_at: clock.now() })))).toBe("invalid_input");
    const gone = value(await watches.create(USER, always()));
    expect(value(await watches.remove(USER, gone.id))).toEqual({ deleted: true });
    expect(code(await watches.remove(USER, gone.id))).toBe("not_found");
    expect(code(await watches.remove("usr_bbbbbbbbbb", expiring.id))).toBe("not_found");
    expect(await watches.onTick(TAPE, frames, 2)).toBe(0);
    expect(await count("notifications")).toBe(0);
  });

  it("refuse a condition the strategy parser refuses, and report it under conditions", async () => {
    const bad = await watches.create(USER, always({ conditions: { all: [{ metric: "liquidity_usd", op: ">", value: 1, ticks: 5 }] } }));
    expect(!bad.ok && bad.error.path).toBe("conditions.all[0].ticks");
  });

  it("never exceed 20 watches per user, even when created at once", async () => {
    const results = await Promise.all(Array.from({ length: MAX_WATCHES_PER_USER + 5 }, (_, i) => watches.create(USER, always({ name: `w${i}` }))));
    expect(results.filter((r) => r.ok)).toHaveLength(MAX_WATCHES_PER_USER);
    expect(results.filter((r) => !r.ok).map(code)).toEqual(Array.from({ length: 5 }, () => "limit_reached"));
    expect(await watches.list(USER)).toHaveLength(MAX_WATCHES_PER_USER);
  });

  it("skip a watch whose stored spec no longer parses, and still fire the others", async () => {
    value(await watches.create(USER, always()));
    await db.batch([db.prepare("INSERT INTO watches (id, user_id, name, spec_json, severity, cooldown_ticks, created_at) VALUES ('watch_bbbbbbbbbb', ?, 'broken', '{not json', 'info', 0, 0)").bind(USER)]);
    expect(await watches.onTick(TAPE, frames, 0)).toBe(1);
    expect(await watches.list(USER)).toHaveLength(1);
  });

  it("leave the firing and its notification together or neither, whichever write fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    value(await watches.create(USER, always()));
    // One batch: claim, notification, one delivery.
    for (const at of [0, 1, 2]) {
      db.failNextBatchAfter(at);
      expect(await watches.onTick(TAPE, frames, 0)).toBe(0);
      expect([await count("notifications"), await count("deliveries")]).toEqual([0, 0]);
      expect((await watches.list(USER))[0]?.last_fired).toBeNull();
    }
    // Nothing was recorded, so the same tick can still fire.
    expect(await watches.onTick(TAPE, frames, 0)).toBe(1);
    expect([await count("notifications"), await count("deliveries")]).toEqual([1, 1]);
    error.mockRestore();
  });

  it("fire once per tick however many evaluators race on it", async () => {
    // A lost race is normal, not an error: nothing may be logged.
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: 2, max: 5 }), fc.integer({ min: 0, max: 3 }), async (s, evaluators, cooldown) => {
        await db.batch([db.prepare("DELETE FROM deliveries"), db.prepare("DELETE FROM notifications"), db.prepare("DELETE FROM watches")]);
        value(await watches.create(USER, always({ cooldown_ticks: cooldown })));
        // Every repository call is a scheduling point: evaluators interleave between reads and the batch.
        const raced = new Proxy(watchRepo, {
          get: (target, prop): unknown => {
            const v: unknown = Reflect.get(target, prop);
            if (typeof v !== "function") return v;
            return async (...args: unknown[]): Promise<unknown> => {
              await s.schedule(Promise.resolve(), `db ${String(prop)}`);
              const out: unknown = await Reflect.apply(v, target, args);
              return out;
            };
          },
        });
        const service = serviceOver(raced);
        const ticks = [0, 1, 2, 3, 4, 5];
        const tasks = ticks.flatMap((i) => Array.from({ length: evaluators }, () => s.schedule(Promise.resolve(), `tick ${i}`).then(() => service.onTick(TAPE, frames, i))));
        await s.waitFor(Promise.all(tasks));
        const notes = await repo.listByUser(USER, 0, 100);
        const firedTicks = notes.map((n) => Number(/^Tick (\d+) /.exec(n.body)?.[1] ?? "-1")).sort((x, y) => x - y);
        // At least one firing; never two on one tick or within a cooldown window, in any order
        // the ticks were evaluated; and every firing has its notification and delivery.
        expect(firedTicks.length).toBeGreaterThanOrEqual(1);
        expect(firedTicks.every((t) => t >= 0)).toBe(true);
        firedTicks.slice(1).forEach((t, i) => expect(t - (firedTicks[i] ?? 0)).toBeGreaterThan(cooldown));
        expect(await count("deliveries")).toBe(notes.length);
        // Claims only move forward, so the watch's last firing is the latest one.
        expect((await watches.list(USER))[0]?.last_fired?.tick).toBe(firedTicks.at(-1));
      }),
      { numRuns: 150 },
    );
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
