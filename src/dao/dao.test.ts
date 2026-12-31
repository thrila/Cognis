import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { newApiKeyDao } from "./api-keys.js";
import { newRunDao, type NewRun } from "./runs.js";
import { newScenarioDao } from "./scenarios.js";
import { newStrategyDao } from "./strategies.js";
import { newTapeFrameDao } from "./tape-frames.js";
import { newTapeGapDao } from "./tape-gaps.js";
import { newTapeDao } from "./tapes.js";
import { newUserDao } from "./users.js";

let db: TestDb;
beforeEach(() => {
  db = sqliteDb();
});
afterEach(() => db.close());

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

const seedUsers = async (d: TestDb, ...ids: string[]) => {
  const users = newUserDao(d);
  await d.batch(ids.map((id, i) => users.insert({ id, walletPubkey: null, createdAt: i })));
};

const run = (over: Partial<NewRun> = {}): NewRun => ({
  id: "run_1",
  userId: "usr_a",
  strategyId: "strat_x",
  strategyVersion: 1,
  scenarioId: null,
  scenarioVersion: null,
  preset: "calm",
  tapeId: "tape_1",
  seed: "18446744073709551615",
  settingsJson: "{}",
  idempotencyKey: null,
  createdAt: 1,
  fromTick: null,
  ...over,
});

describe("users and api keys", () => {
  // MN-API-1: a revoked key is never found, so it can never read or write.
  it("finds only active keys by hash, and revoke is owner-only and one-way", async () => {
    await seedUsers(db, "usr_a", "usr_b");
    const keys = newApiKeyDao(db);
    await db.batch([
      keys.insert({ id: "key_1", userId: "usr_a", keyHash: HASH_A, label: "a", createdAt: 1, revokedAt: null, expiresAt: null }),
      keys.insert({ id: "key_2", userId: "usr_b", keyHash: HASH_B, label: "b", createdAt: 2, revokedAt: null, expiresAt: null }),
    ]);
    expect((await keys.findActiveByHash(HASH_A, 10))?.userId).toBe("usr_a");

    expect((await keys.revoke("usr_b", "key_1", 5).run()).meta.changes).toBe(0);
    expect(await keys.findActiveByHash(HASH_A, 10)).not.toBeNull();
    expect((await keys.revoke("usr_a", "key_1", 5).run()).meta.changes).toBe(1);
    expect(await keys.findActiveByHash(HASH_A, 10)).toBeNull();
    expect((await keys.revoke("usr_a", "key_1", 9).run()).meta.changes).toBe(0);
    expect((await keys.listByUser("usr_a"))[0]?.revokedAt).toBe(5);
    expect(await newUserDao(db).get("usr_b")).toEqual({ id: "usr_b", walletPubkey: null, createdAt: 1 });
    expect(await newUserDao(db).getByWallet("nope")).toBeNull();
  });

  it("refuses a second key with the same hash", async () => {
    await seedUsers(db, "usr_a");
    const keys = newApiKeyDao(db);
    await keys.insert({ id: "key_1", userId: "usr_a", keyHash: HASH_A, label: "a", createdAt: 1, revokedAt: null, expiresAt: null }).run();
    await expect(keys.insert({ id: "key_2", userId: "usr_a", keyHash: HASH_A, label: "a", createdAt: 1, revokedAt: null, expiresAt: null }).run()).rejects.toThrow();
  });
});

describe("batch", () => {
  // Crash test: a failure part-way through a batch leaves no statement applied.
  it("applies all statements or none", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.nat(), async (count, cut) => {
        const d = sqliteDb();
        const users = newUserDao(d);
        const stmts = Array.from({ length: count }, (_, i) => users.insert({ id: `usr_${i}`, walletPubkey: null, createdAt: i }));
        d.failNextBatchAfter(cut % count);
        await expect(d.batch(stmts)).rejects.toThrow("injected crash");
        const none = (await Promise.all(stmts.map((_, i) => users.get(`usr_${i}`)))).every((u) => u === null);
        await d.batch(stmts);
        const all = (await Promise.all(stmts.map((_, i) => users.get(`usr_${i}`)))).every((u) => u !== null);
        d.close();
        return none && all;
      }),
      { numRuns: 30 },
    );
  });
});

describe("versioned strategies and scenarios", () => {
  // MN-ST-4: versions are 1..n with no gaps, old versions never change, ids never change owner.
  it("numbers versions 1..n and keeps every old version", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(fc.constantFrom("strat_p", "strat_q"), fc.string({ maxLength: 8 })), { maxLength: 12 }), async (edits) => {
        const d = sqliteDb();
        await seedUsers(d, "usr_a");
        const dao = newStrategyDao(d);
        const seen = new Map<string, string[]>();
        for (const [id, spec] of edits) {
          const v = await dao.insertNextVersion({ id, userId: "usr_a", name: id, specJson: spec, createdBy: "test", createdAt: 0 });
          const list = seen.get(id) ?? [];
          list.push(spec);
          seen.set(id, list);
          if (v !== list.length) return false;
        }
        for (const [id, specs] of seen) {
          for (let i = 0; i < specs.length; i++) if ((await dao.get("usr_a", id, i + 1))?.specJson !== specs[i]) return false;
          if ((await dao.get("usr_a", id, null))?.version !== specs.length) return false;
        }
        const latest = await dao.listLatest("usr_a");
        d.close();
        return latest.length === seen.size;
      }),
      { numRuns: 40 },
    );
  });

  // MN-API-2: another user can neither read nor add a version to someone else's id.
  it("keeps ids private to their owner", async () => {
    await seedUsers(db, "usr_a", "usr_b");
    const strategies = newStrategyDao(db);
    const scenarios = newScenarioDao(db);
    await strategies.insertNextVersion({ id: "strat_p", userId: "usr_a", name: "p", specJson: "{}", createdBy: "t", createdAt: 0 });
    await scenarios.insertNextVersion({ id: "scn_p", userId: "usr_a", name: "p", shocksJson: "[]", createdAt: 0 });
    expect(await strategies.get("usr_b", "strat_p", null)).toBeNull();
    expect(await scenarios.get("usr_b", "scn_p", 1)).toBeNull();
    await expect(strategies.insertNextVersion({ id: "strat_p", userId: "usr_b", name: "p", specJson: "{}", createdBy: "t", createdAt: 0 })).rejects.toThrow();
    await expect(scenarios.insertNextVersion({ id: "scn_p", userId: "usr_b", name: "p", shocksJson: "[]", createdAt: 0 })).rejects.toThrow();
    expect(await scenarios.insertNextVersion({ id: "scn_p", userId: "usr_a", name: "p2", shocksJson: "[1]", createdAt: 1 })).toBe(2);
    expect((await scenarios.get("usr_a", "scn_p", null))?.shocksJson).toBe("[1]");
    expect((await scenarios.listLatest("usr_a")).map((s) => s.version)).toEqual([2]);
    expect(await strategies.listLatest("usr_b")).toEqual([]);
  });
});

describe("runs", () => {
  // MN-RU-3: two inserts with one idempotency key make one run.
  it("keeps one run per idempotency key", async () => {
    await seedUsers(db, "usr_a", "usr_b");
    const runs = newRunDao(db);
    const first = await runs.insert(run({ id: "run_1", idempotencyKey: "k" }), 5).run();
    const second = await runs.insert(run({ id: "run_2", idempotencyKey: "k" }), 5).run();
    const other = await runs.insert(run({ id: "run_3", userId: "usr_b", idempotencyKey: "k" }), 5).run();
    const noKey = await db.batch([runs.insert(run({ id: "run_4" }), 5), runs.insert(run({ id: "run_5" }), 5)]);
    expect([first.meta.changes, second.meta.changes, other.meta.changes]).toEqual([1, 0, 1]);
    expect(noKey.map((r) => r.meta.changes)).toEqual([1, 1]);
    expect((await runs.getByIdempotencyKey("usr_a", "k"))?.id).toBe("run_1");
    expect(await runs.get("usr_b", "run_1")).toBeNull();
    expect([await runs.exists("run_1"), await runs.exists("run_2")]).toEqual([true, false]);
    expect(await runs.countLineage("usr_a", "strat_x", "tape_1", "calm")).toBe(3);
  });

  // MN-RP-3: a finished report is never replaced, and the anchor is written once.
  it("finishes once and anchors once", async () => {
    await seedUsers(db, "usr_a");
    const runs = newRunDao(db);
    await runs.insert(run(), 5).run();
    expect((await runs.setDevnetTx("run_1", "tx0").run()).meta.changes).toBe(0);
    expect((await runs.finish("run_1", '{"a":1}', "h1", 10, null).run()).meta.changes).toBe(1);
    expect((await runs.finish("run_1", '{"a":2}', "h2", 11, null).run()).meta.changes).toBe(0);
    expect((await runs.fail("run_1", "late", 12).run()).meta.changes).toBe(0);
    expect((await runs.setDevnetTx("run_1", "tx1").run()).meta.changes).toBe(1);
    expect((await runs.setDevnetTx("run_1", "tx2").run()).meta.changes).toBe(0);
    expect(await runs.get("usr_a", "run_1")).toMatchObject({ status: "done", reportJson: '{"a":1}', reportHash: "h1", devnetTx: "tx1", finishedAt: 10 });

    await runs.insert(run({ id: "run_2", createdAt: 2 }), 5).run();
    expect((await runs.fail("run_2", "boom", 3).run()).meta.changes).toBe(1);
    expect((await runs.listRecent("usr_a", 10)).map((r) => r.id)).toEqual(["run_2", "run_1"]);
    expect((await runs.archiveAll("usr_a").run()).meta.changes).toBe(2);
    expect(await runs.listRecent("usr_a", 10)).toEqual([]);
  });

  // A live run stores its first tick at start and its last when it finishes; only running live
  // runs count toward the open forward-test cap.
  it("stores a live run's window and counts the open ones", async () => {
    await seedUsers(db, "usr_a");
    const runs = newRunDao(db);
    await db.batch([runs.insert(run({ id: "run_1", fromTick: 40 }), 5), runs.insert(run({ id: "run_2", fromTick: 7 }), 5), runs.insert(run({ id: "run_3" }), 5)]);
    expect(await runs.countLive("usr_a")).toBe(2);
    expect((await runs.finish("run_1", "{}", "h", 5, 90).run()).meta.changes).toBe(1);
    expect(await runs.countLive("usr_a")).toBe(1);
    expect(await runs.get("usr_a", "run_1")).toMatchObject({ fromTick: 40, toTick: 90 });
    expect(await runs.get("usr_a", "run_3")).toMatchObject({ fromTick: null, toTick: null });
  });

  // The cap is checked inside the insert: a live run past it is not stored, a plain run always is.
  it("stores a live run only while the user is under the cap", async () => {
    await seedUsers(db, "usr_a");
    const runs = newRunDao(db);
    expect((await runs.insert(run({ id: "run_1", fromTick: 1 }), 2).run()).meta.changes).toBe(1);
    expect((await runs.insert(run({ id: "run_2", fromTick: 1 }), 2).run()).meta.changes).toBe(1);
    expect((await runs.insert(run({ id: "run_3", fromTick: 1 }), 2).run()).meta.changes).toBe(0);
    expect((await runs.insert(run({ id: "run_4" }), 2).run()).meta.changes).toBe(1);
    expect(await runs.countLive("usr_a")).toBe(2);
  });
});

describe("tapes", () => {
  // MN-TR-5 style idempotence: re-inserting a frame keeps the first copy.
  it("stores frames once and reads ranges in order", async () => {
    const tapes = newTapeDao(db);
    const frames = newTapeFrameDao(db);
    await tapes.insert({ id: "tape_1", name: "t", poolAddresses: ["P1", "P2"], tickSeconds: 1, startedAt: 0, endedAt: null, status: "recording", r2Key: null }).run();
    await db.batch([3, 1, 2].map((t) => frames.insert("tape_1", { tick: t, ts: t * 1000, frameJson: `f${t}` })));
    expect((await frames.insert("tape_1", { tick: 2, ts: 0, frameJson: "other" }).run()).meta.changes).toBe(0);
    expect((await frames.range("tape_1", 2, 9)).map((f) => f.frameJson)).toEqual(["f2", "f3"]);
    expect((await frames.last("tape_1"))?.frameJson).toBe("f3");
    expect(await frames.last("tape_none")).toBeNull();
    expect((await tapes.finish("tape_1", 5, "r2/tape_1").run()).meta.changes).toBe(1);
    expect((await tapes.finish("tape_1", 6, null).run()).meta.changes).toBe(0);
    expect(await tapes.get("tape_1")).toMatchObject({ status: "done", endedAt: 5, r2Key: "r2/tape_1", poolAddresses: ["P1", "P2"] });
    expect((await tapes.list()).length).toBe(1);
  });

  it("the recorder's inserts write while a tape records and nothing once it is done", async () => {
    const tapes = newTapeDao(db);
    const frames = newTapeFrameDao(db);
    const gaps = newTapeGapDao(db);
    await tapes.insert({ id: "tape_2", name: "t", poolAddresses: ["P1"], tickSeconds: 1, startedAt: 0, endedAt: null, status: "recording", r2Key: null }).run();
    expect((await frames.insertWhileRecording("tape_2", { tick: 0, ts: 0, frameJson: "f0" }).run()).meta.changes).toBe(1);
    expect((await gaps.insertWhileRecording({ tapeId: "tape_2", fromTick: 1, toTick: 1, reason: "r" }).run()).meta.changes).toBe(1);
    await tapes.finish("tape_2", 5, null).run();
    expect((await frames.insertWhileRecording("tape_2", { tick: 2, ts: 0, frameJson: "f2" }).run()).meta.changes).toBe(0);
    expect((await gaps.insertWhileRecording({ tapeId: "tape_2", fromTick: 3, toTick: 3, reason: "r" }).run()).meta.changes).toBe(0);
    expect((await frames.insertWhileRecording("tape_none", { tick: 0, ts: 0, frameJson: "x" }).run()).meta.changes).toBe(0);
    expect((await frames.range("tape_2", 0, 9)).map((f) => f.frameJson)).toEqual(["f0"]);
    expect((await gaps.listByTape("tape_2")).map((g) => g.fromTick)).toEqual([1]);
  });
});
