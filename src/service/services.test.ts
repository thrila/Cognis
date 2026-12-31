import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tapeArb } from "../../test/fixtures.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import { EXAMPLE_STRATEGY } from "../core/strategy.js";
import { encodeFrame } from "../core/tape-codec.js";
import type { TapeFrame } from "../core/tape.js";
import { newTapeFrameDao } from "../dao/tape-frames.js";
import { newTapeDao } from "../dao/tapes.js";
import { newKeyLimits } from "../do/key-limits.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newScenarioRepository, newStrategyRepository, newTapeRepository } from "../repository/catalog.js";
import { newRunRepository, type RunRepository } from "../repository/runs.js";
import { newAuthService, type AuthService } from "./auth.js";
import { newCatalogService, type CatalogService } from "./catalog.js";
import { MAX_LIVE, newRunService, StartRunInput, type RunService, type RunSlots } from "./runs.js";

const TAPE = "tape_aaaaaaaaaa";

// Enters on every tick it can, so it pays fees and usually loses under Calm.
const ALWAYS_IN = {
  name: "always-in",
  universe: { max_pools: 2 },
  entry: { all: [{ metric: "liquidity_usd", op: ">", value: 0 }] },
  size: { type: "pct_equity", value: 20, max_slippage_pct: 50 },
  exit: { any: [{ type: "max_hold_ticks", value: 2 }] },
  risk: { max_drawdown_pct: 90, max_open_positions: 2, cooldown_ticks: 0 },
};

const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};

const memorySlots = (clock: ReturnType<typeof fixedClock>, runs: { exists(id: string): Promise<boolean> }): RunSlots => {
  const perKey = new Map<string, ReturnType<typeof newKeyLimits>>();
  const of = (keyId: string) => {
    let l = perKey.get(keyId);
    if (l === undefined) {
      l = newKeyLimits({ load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() }, clock, (id) => runs.exists(id));
      perKey.set(keyId, l);
    }
    return l;
  };
  return {
    reserve: (k, r, i) => of(k).reserve(r, i),
    confirm: (k, r) => of(k).confirm(r),
    release: (k, r) => of(k).release(r),
    finish: (k, r) => of(k).finish(r),
    quota: (k) => of(k).quota(),
  };
};

interface World {
  db: TestDb;
  auth: AuthService;
  catalog: CatalogService;
  runs: RunService;
  memos: string[];
  settle(): Promise<unknown>;
}

const world = async (frames: readonly TapeFrame[], seed = 1n, status: "recording" | "done" = "done", wrap: (r: RunRepository) => RunRepository = (r) => r): Promise<World> => {
  const db = sqliteDb();
  const clock = fixedClock(1_700_000_000_000);
  let n = seed;
  const random = () => seededRandom(n++);
  let secrets = 0;
  const secret = () => (secrets++).toString(16).padStart(48, "0");
  const runRepo = wrap(newRunRepository(db));
  const auth = newAuthService(newAccountRepository(db), clock, random, secret);
  const catalog = newCatalogService(newStrategyRepository(db), newScenarioRepository(db), clock, random);
  const memos: string[] = [];
  const pending: Promise<unknown>[] = [];
  const runs = newRunService({
    runs: runRepo,
    tapes: newTapeRepository(db),
    blobs: { get: () => Promise.resolve(null) },
    catalog,
    slots: memorySlots(clock, runRepo),
    clock,
    random,
    anchor: { anchor: (memo) => Promise.resolve(`sig${memos.push(memo)}`) },
    background: (work) => pending.push(work),
  });
  const tapes = newTapeDao(db);
  const frameDao = newTapeFrameDao(db);
  await tapes.insert({ id: TAPE, name: "t", poolAddresses: [], tickSeconds: 1, startedAt: 0, endedAt: status === "done" ? 1 : null, status, r2Key: null }).run();
  await db.batch(frames.map((f) => frameDao.insert(TAPE, { tick: f.tick, ts: f.tick * 1000, frameJson: encodeFrame(f) })));
  return { db, auth, catalog, runs, memos, settle: () => Promise.all(pending) };
};

let w: World;
afterEach(() => w.db.close());

describe("auth", () => {
  beforeEach(async () => {
    w = await world([]);
  });

  // MN-API-1 and MN-API-3.
  it("accepts only active keys and stores only their hash", async () => {
    const a = await w.auth.createUser(null, "laptop");
    expect(value(await w.auth.authenticate(`Bearer ${a.key}`))).toEqual({ userId: a.userId, keyId: a.keyId });
    for (const header of [null, "", a.key, `Bearer ${a.key} x`, `Basic ${a.key}`, `Bearer ${a.key.slice(0, -1)}${a.key.endsWith("f") ? "e" : "f"}`, "Bearer cg_short"]) {
      expect((await w.auth.authenticate(header)).ok, String(header)).toBe(false);
    }
    const rows = await w.db.prepare("SELECT * FROM api_keys").all();
    expect(JSON.stringify(rows.results)).not.toContain(a.key.slice(3));
    const second = await w.auth.addKey(a.userId, "ci");
    expect(value(await w.auth.revokeKey(a.userId, a.keyId))).toBe(true);
    expect((await w.auth.authenticate(`Bearer ${a.key}`)).ok).toBe(false);
    expect((await w.auth.authenticate(`Bearer ${second.key}`)).ok).toBe(true);
    expect((await w.auth.revokeKey(a.userId, a.keyId)).ok).toBe(false);
  });
  // MN-WEB-2: a sign-in ends when its time is up; an agent's key does not.
  it("ends a sign-in on time, and leaves an agent's key alone", async () => {
    const a = await w.auth.createUser(null, "agent");
    const signedIn = await w.auth.addKey(a.userId, "privy", 1_000);
    const over = await w.auth.addKey(a.userId, "privy", 0);
    const works = async (key: string): Promise<boolean> => (await w.auth.authenticate(`Bearer ${key}`)).ok;
    expect([await works(a.key), await works(signedIn.key), await works(over.key)]).toEqual([true, true, false]);
  });
});

describe("strategies and runs", () => {
  const start = (strategy: string, extra: object = {}) => StartRunInput.parse({ strategy, tape: TAPE, seed: "42", ...extra });

  // MN-ST-2, MN-API-2, MN-RU-3.
  it("refuses invalid strategies, keeps users apart and dedupes starts", async () => {
    const frames = fc.sample(tapeArb, { numRuns: 1, seed: 7 })[0] ?? [];
    w = await world(frames);
    const a = await w.auth.createUser(null, "a");
    const b = await w.auth.createUser(null, "b");
    const bad = await w.catalog.createStrategy(a.userId, { ...EXAMPLE_STRATEGY, size: { type: "pct_equity", value: 10, max_slippage_pct: 200 } }, "test", null);
    expect(bad.ok ? "saved" : bad.error.code).toBe("invalid_input");
    expect(await w.catalog.listStrategies(a.userId)).toEqual([]);

    const s = value(await w.catalog.createStrategy(a.userId, EXAMPLE_STRATEGY, "test", null));
    expect(s.version).toBe(1);
    expect((await w.catalog.getStrategy(b.userId, { id: s.id, version: null })).ok).toBe(false);
    expect((await w.catalog.createStrategy(b.userId, EXAMPLE_STRATEGY, "test", s.id)).ok).toBe(false);
    expect((await w.runs.start({ userId: b.userId, keyId: b.keyId }, start(s.id))).ok).toBe(false);

    const callerA = { userId: a.userId, keyId: a.keyId };
    const first = value(await w.runs.start(callerA, start(`${s.id}@1`, { idempotency_key: "once" })));
    const again = value(await w.runs.start(callerA, start(`${s.id}@1`, { idempotency_key: "once" })));
    expect(first.status).toBe("done");
    // MN-SOL-1: the memo carries exactly the stored report hash, and the signature is kept.
    await w.settle();
    const anchored = value(await w.runs.get(a.userId, first.id, "summary"));
    expect(w.memos).toHaveLength(1);
    expect(w.memos[0]).toContain(`report_sha256=${first.report_hash ?? "missing"} `);
    expect(w.memos[0]).toContain(`run=${first.id} `);
    expect(anchored.devnet_tx).toBe("sig1");
    expect(anchored.devnet_url).toBe("https://explorer.solana.com/tx/sig1?cluster=devnet");
    expect(again.id).toBe(first.id);
    expect(again.warnings).toHaveLength(1);
    expect((await w.runs.get(b.userId, first.id, "summary")).ok).toBe(false);
    expect((await w.runs.list(a.userId, 10)).map((r) => r.id)).toEqual([first.id]);

    const full = value(await w.runs.get(a.userId, first.id, "full")).report;
    expect(full?.detail).toBe("full");
    expect(full !== null && "equity_curve" in full ? full.equity_curve.length : 0).toBeGreaterThan(0);
    expect(value(await w.runs.explain(a.userId, first.id)).at(-1)).toContain("stress score");
    expect(value(await w.runs.compare(a.userId, [first.id])).map((r) => r.id)).toEqual([first.id]);
    expect(await w.runs.resetWorkspace(a.userId)).toBe(1);
    expect(await w.runs.list(a.userId, 10)).toEqual([]);
  });

  // STRESS_FORMULA: a Calm run is compared with itself, so a losing Calm run with every check
  // passed scores 100, and its score is 100 minus 15 per failed check.
  it("scores a calm run against its own calm P&L", async () => {
    let losingRuns = 15;
    await fc.assert(
      fc.asyncProperty(tapeArb, async (frames) => {
        w = await world(frames);
        const u = await w.auth.createUser(null, "u");
        const s = value(await w.catalog.createStrategy(u.userId, ALWAYS_IN, "test", null));
        const r = value(await w.runs.start({ userId: u.userId, keyId: u.keyId }, start(s.id)));
        const report = r.report;
        if (report !== null && !report.net_pnl.micro.startsWith("-")) losingRuns -= 1;
        w.db.close();
        w = await world([]);
        if (report === null) return false;
        const failed = report.checks.filter((c) => !c.passed).length;
        return report.stress_score === Math.max(0, 100 - 15 * failed);
      }),
      { numRuns: 15 },
    );
    expect(losingRuns).toBeGreaterThanOrEqual(3); // the property was exercised on losing runs (about half lose)
  });

  // MN-SC-5: a holdout's shocks are hidden until the run ends, and the caller cannot choose
  // the seed that would let it compute them.
  it("runs holdouts on a server seed, hides that seed while running and replays them exactly", async () => {
    expect(StartRunInput.safeParse({ strategy: "strat_aaaaaaaaaa@1", tape: TAPE, scenario: "holdout", seed: "7" }).success).toBe(false);
    expect(StartRunInput.safeParse({ strategy: "strat_aaaaaaaaaa@1", tape: TAPE, scenario: "holdout" }).success).toBe(true);
    await fc.assert(
      fc.asyncProperty(tapeArb, async (frames) => {
        w = await world(frames);
        const u = await w.auth.createUser(null, "u");
        const s = value(await w.catalog.createStrategy(u.userId, ALWAYS_IN, "test", null));
        const r = value(await w.runs.start({ userId: u.userId, keyId: u.keyId }, StartRunInput.parse({ strategy: s.id, tape: TAPE, scenario: "holdout" })));
        expect(r.scenario).toBe("holdout");
        expect(r.status).toBe("done");
        expect(r.seed).not.toBeNull();
        // Once done, the report reveals the schedule, and a fresh replay matches the stored hash.
        const again = value(await w.runs.get(u.userId, r.id, "standard"));
        expect(again.report?.shocks.length ?? 0).toBeGreaterThanOrEqual(2);
        expect(again.report_hash).toBe(r.report_hash);
        expect(again.report?.stress_score).toBe(r.report?.stress_score);

        // A holdout row that is still running shows no seed.
        const runRepo = newRunRepository(w.db);
        await runRepo.create({ id: "run_bbbbbbbbbb", userId: u.userId, strategyId: s.id, strategyVersion: 1, scenarioId: null, scenarioVersion: null, preset: "holdout", tapeId: TAPE, seed: "5", settingsJson: "{}", idempotencyKey: null, createdAt: 0, fromTick: null }, MAX_LIVE);
        const running = value(await w.runs.get(u.userId, "run_bbbbbbbbbb", "summary"));
        expect(running.status).toBe("running");
        expect(running.seed).toBeNull();
        expect(running.report).toBeNull();
        w.db.close();
        w = await world([]);
      }),
      { numRuns: 10 },
    );
  });

  // MN-RU-1: same tape, scenario, strategy version, settings and seed give the same report hash,
  // in a fresh database with different ids.
  // A recorded tape has no frame until its first anchor, so ticks can start late or have
  // holes longer than one page of frames.
  it("replays a tape whose frames start after a hole longer than a page", async () => {
    const frames = (fc.sample(tapeArb, { seed: 4, numRuns: 1 })[0] ?? []).map((f) => ({ ...f, tick: f.tick + 2_500, bars: f.bars.map((b) => ({ ...b, lastUpdateTick: b.lastUpdateTick + 2_500 })) }));
    w = await world(frames);
    const u = await w.auth.createUser(null, "u");
    const s = value(await w.catalog.createStrategy(u.userId, EXAMPLE_STRATEGY, "test", null));
    const r = value(await w.runs.start({ userId: u.userId, keyId: u.keyId }, start(s.id, { scenario: "calm" })));
    expect(r.report_hash).not.toBeNull();
  });

  it("gives the same report hash for the same inputs", async () => {
    await fc.assert(
      fc.asyncProperty(tapeArb, fc.constantFrom("calm", "rug_storm", "liquidity_crunch", "bad_data_day"), fc.integer({ min: 0, max: 3 }), async (frames, scenario, delay) => {
        const hashes: (string | null)[] = [];
        for (const seed of [1n, 99n]) {
          w = await world(frames, seed);
          const u = await w.auth.createUser(null, "u");
          const s = value(await w.catalog.createStrategy(u.userId, EXAMPLE_STRATEGY, "test", null));
          const r = value(await w.runs.start({ userId: u.userId, keyId: u.keyId }, start(s.id, { scenario, settings: { delay_ticks: delay } })));
          hashes.push(r.report_hash);
          expect(value(await w.runs.get(u.userId, r.id, "standard")).report).not.toBeNull();
          w.db.close();
        }
        w = await world([]);
        return hashes[0] !== null && hashes[0] === hashes[1];
      }),
      { numRuns: 15 },
    );
  });
});

describe("forward tests", () => {
  const start = (strategy: string, extra: object = {}) => StartRunInput.parse({ strategy, tape: TAPE, seed: "42", ...extra });
  const live = (strategy: string, extra: object = {}) => StartRunInput.parse({ strategy, tape: TAPE, seed: "42", live: true, ...extra });
  const append = (frames: readonly TapeFrame[]) => {
    const dao = newTapeFrameDao(w.db);
    return w.db.batch(frames.map((f) => dao.insert(TAPE, { tick: f.tick, ts: f.tick * 1000, frameJson: encodeFrame(f) })));
  };

  // MN-RU-2 and MN-RU-1 for live runs: a live run sees only ticks recorded after it started,
  // and once stopped its report is exactly the report of a plain run over the same ticks, and
  // stays so however much more the tape records.
  it("sees no tick from before its start and closes on a window that replays exactly", async () => {
    await fc.assert(
      fc.asyncProperty(tapeArb, fc.integer({ min: 1, max: 8 }), fc.integer({ min: 2, max: 30 }), async (frames, before, during) => {
        const prefix = frames.slice(0, before);
        const window = frames.slice(before, before + during);
        const after = frames.slice(before + during);
        w = await world(prefix, 1n, "recording");
        const u = await w.auth.createUser(null, "u");
        const caller = { userId: u.userId, keyId: u.keyId };
        const s = value(await w.catalog.createStrategy(u.userId, ALWAYS_IN, "test", null));
        const started = value(await w.runs.start(caller, live(s.id)));
        expect(started.status).toBe("running");
        expect(started.live).toEqual({ from_tick: before, to_tick: null, through_tick: null });

        await append(window);
        const sofar = value(await w.runs.get(u.userId, started.id, "full"));
        expect(sofar.status).toBe("running");
        expect(sofar.report_hash).toBeNull();
        expect(sofar.live?.through_tick).toBe(window.at(-1)?.tick);
        const report = sofar.report;
        const ticks = report !== null && "equity_curve" in report ? report.equity_curve.map((p) => p.tick) : [];
        expect(ticks.length).toBeGreaterThan(0);
        expect(Math.min(...ticks)).toBe(before);

        const stopped = value(await w.runs.stop(u.userId, started.id));
        expect(stopped.status).toBe("done");
        expect(stopped.live?.to_tick).toBe(window.at(-1)?.tick);
        expect(stopped.report_hash).not.toBeNull();
        await append(after);
        const later = value(await w.runs.get(u.userId, started.id, "summary"));
        expect(later.report_hash).toBe(stopped.report_hash);
        expect(later.report?.stress_score).toBe(stopped.report?.stress_score);
        await w.settle();
        expect(w.memos.at(-1)).toContain(`ticks=${String(before)}-${String(window.at(-1)?.tick)}`);
        const hash = stopped.report_hash;
        w.db.close();

        // A plain run over the window's frames alone gives the same report.
        w = await world(window);
        const v = await w.auth.createUser(null, "u");
        const t = value(await w.catalog.createStrategy(v.userId, ALWAYS_IN, "test", null));
        const plain = value(await w.runs.start({ userId: v.userId, keyId: v.keyId }, start(t.id, { scenario: "calm" })));
        expect(plain.report_hash).toBe(hash);
      }),
      { numRuns: 15 },
    );
  });

  it("closes when the tape finishes, and refuses what it cannot do", async () => {
    const frames = fc.sample(tapeArb, { seed: 7, numRuns: 1 })[0] ?? [];
    w = await world(frames.slice(0, 3), 1n, "recording");
    const u = await w.auth.createUser(null, "u");
    const caller = { userId: u.userId, keyId: u.keyId };
    const s = value(await w.catalog.createStrategy(u.userId, ALWAYS_IN, "test", null));

    expect(StartRunInput.safeParse({ strategy: s.id, tape: TAPE, live: true, scenario: "rug_storm" }).success).toBe(false);
    expect(StartRunInput.safeParse({ strategy: s.id, tape: TAPE, live: true, scenario: "holdout" }).success).toBe(false);
    expect(StartRunInput.safeParse({ strategy: s.id, tape: TAPE, live: true, study: "study_aaaaaaaaaa@1" }).success).toBe(false);

    // Stopped before any tick arrived: it fails rather than report on nothing.
    const empty = value(await w.runs.start(caller, live(s.id)));
    expect(value(await w.runs.stop(u.userId, empty.id)).status).toBe("failed");

    const open = value(await w.runs.start(caller, live(s.id)));
    await append(frames.slice(3));
    await newTapeDao(w.db).finish(TAPE, 2, null).run();
    const closed = value(await w.runs.get(u.userId, open.id, "summary"));
    expect(closed.status).toBe("done");
    expect(closed.live).toEqual({ from_tick: 3, to_tick: frames.at(-1)?.tick, through_tick: frames.at(-1)?.tick });

    const finished = await w.runs.start(caller, live(s.id));
    expect(finished.ok ? null : finished.error.code).toBe("invalid_input");
    const plain = value(await w.runs.start(caller, start(s.id)));
    const notLive = await w.runs.stop(u.userId, plain.id);
    expect(notLive.ok ? null : notLive.error.code).toBe("invalid_input");
  });

  it("caps the live runs one user has open", async () => {
    w = await world([], 1n, "recording");
    const u = await w.auth.createUser(null, "u");
    const s = value(await w.catalog.createStrategy(u.userId, ALWAYS_IN, "test", null));
    for (let i = 0; i < MAX_LIVE; i += 1) value(await w.runs.start({ userId: u.userId, keyId: u.keyId }, live(s.id)));
    const over = await w.runs.start({ userId: u.userId, keyId: u.keyId }, live(s.id));
    expect(over.ok ? null : over.error.code).toBe("limit_reached");
  });

  // MN-API-4 for forward tests: the cap is per user, and one user can hold several keys (each
  // OAuth or wallet sign-in adds one), so the per-key slots cannot enforce it. Starts racing on
  // two keys must still never leave more than MAX_LIVE live runs open.
  it("never opens more than MAX_LIVE live runs for one user, under concurrent starts on two keys", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: MAX_LIVE + 1, max: MAX_LIVE + 4 }), async (sched, starts) => {
        // Every repository call is a scheduling point, so the starts interleave between reads and writes.
        const raced = (r: RunRepository): RunRepository =>
          new Proxy(r, {
            get: (target, prop): unknown => {
              const v: unknown = Reflect.get(target, prop);
              if (typeof v !== "function") return v;
              return async (...args: unknown[]): Promise<unknown> => {
                await sched.schedule(Promise.resolve(), `runs ${String(prop)}`);
                const out: unknown = await Reflect.apply(v, target, args);
                return out;
              };
            },
          });
        w = await world([], 1n, "recording", raced);
        const u = await w.auth.createUser(null, "u");
        const other = await w.auth.addKey(u.userId, "second");
        const s = value(await w.catalog.createStrategy(u.userId, ALWAYS_IN, "test", null));
        const keys = [u.keyId, other.keyId];
        const tasks = Array.from({ length: starts }, (_, i) => w.runs.start({ userId: u.userId, keyId: keys[i % 2] ?? u.keyId }, live(s.id)));
        const results = await sched.waitFor(Promise.all(tasks));
        const opened = results.filter((r) => r.ok).length;
        expect(opened).toBe(MAX_LIVE);
        expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.error.code === "limit_reached")).toBe(true);
        w.db.close();
      }),
      { numRuns: 60 },
    );
    w = await world([]);
  });
});
