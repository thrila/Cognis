import fc from "fast-check";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeGaruda, HOUR } from "../../test/fake-garuda.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import type { SqlDb } from "../dao/db.js";
import { KEPT_TESTS, newPlaybookDao, STAGES, type Stage } from "../dao/playbooks.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { ExecutionRepository } from "../repository/execution.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { EvidenceService, OptimiseInput } from "./evidence.js";
import { BacktestPlaybookInput, ExecutionService, MatchInput, newAccountReads, ProductInput, StartDeploymentInput, SweepInput } from "./execution.js";
import { HistoryInput, HistoryService, OpenTestInput } from "./history.js";
import { MarketStore } from "./market-store.js";

// SPEC.md "Locked phases".

const U = "usr_aaaaaaaaaa";
const OTHER = "usr_bbbbbbbbbb";
const fileOf = (n: number) => ({ source: `name = "Always ${String(n)}"
timeframe = "1h"
universe = ["SOL"]
length = param(3, min=2, max=10)

def on_bar():
    if close > 0 and sma(close, length) > 0:
        go_long(stop=2, target=4)
` });

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let garuda: FakeGaruda;
let seed = 1n;
const world = (over: SqlDb = db) => {
  const data = { rules: garuda.rules, markets: garuda.markets, live: (m: string, t: string) => garuda.candles(m, t, 0, clock.now()), window: (m: string, t: string) => garuda.candles(m, t, 0, clock.now()) };
  const store = new MarketStore(new MarketStoreDao(db), data, garuda, clock);
  const repo = new ExecutionRepository(over);
  const s = new ExecutionService({ repo, venue: garuda, data, store, vault: null, clock, random: () => seededRandom(seed++), notify: { system: () => Promise.resolve("ntf_aaaaaaaaaa") }, refCode: null, reads: newAccountReads(clock), wake: () => undefined });
  const evidence = new EvidenceService(s, store);
  return { s, evidence, history: new HistoryService(repo.playbooks, evidence) };
};
const fresh = async () => {
  db = sqliteDb();
  clock = fixedClock(20_000 * 86_400_000 + HOUR);
  garuda = new FakeGaruda(clock);
  for (const u of [U, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
};
beforeEach(async () => {
  await fresh();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});
const get = <T extends z.ZodType>(schema: T, r: Result<unknown>): z.output<T> => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return schema.parse(r.value);
};
type Ref = { id: string; version: number };
const save = async (s: ExecutionService, spec: unknown = fileOf(1), id: string | null = null): Promise<Ref> => {
  const [i = "", v = ""] = get(z.object({ playbook: z.string() }), await s.create(U, spec, "test", id)).playbook.split("@");
  return { id: i, version: Number(v) };
};
const text = (p: Ref): string => `${p.id}@${String(p.version)}`;
const backtest = (s: ExecutionService, what: object, user = U) => s.backtest(user, BacktestPlaybookInput.parse(what));
const prove = async (s: ExecutionService, p: Ref, passes: boolean, program = "squire") => {
  garuda.rising = passes;
  const r = await s.prove(U, { playbook: p, program });
  garuda.rising = false;
  return r;
};
const History = z.object({ versions: z.array(z.object({ version: z.number(), stage: z.enum(STAGES), tests: z.array(z.object({ id: z.string(), times: z.number(), replayable: z.boolean(), trades: z.number(), net_pnl: z.string() })), validations: z.array(z.object({ passed: z.boolean() })) })) });
const seen = async (h: HistoryService, p: Ref) => get(History, await h.versions(U, HistoryInput.parse({ playbook: p.id }))).versions;
const stageOf = async (p: Ref): Promise<Stage> => z.object({ stage: z.enum(STAGES) }).parse(await db.prepare("SELECT stage FROM playbooks WHERE id = ? AND version = ?").bind(p.id, p.version).first()).stage;

describe("the stage of a version", () => {
  // MN-LP-1, exhaustive: every stage to every stage, asked of the database itself.
  it("moves only along the path, whoever writes it", async () => {
    const allowed = new Set(["test>validating", "failed>validating", "validating>validating", "validating>paper", "validating>failed", "paper>live", "live>live"]);
    const way: Record<Stage, Stage[]> = { test: [], validating: ["validating"], failed: ["validating", "failed"], paper: ["validating", "paper"], live: ["validating", "paper", "live"] };
    const { s } = world();
    let n = 0;
    for (const from of STAGES)
      for (const to of STAGES) {
        const p = await save(s, fileOf((n += 1)));
        const put = (stage: Stage) => db.prepare("UPDATE playbooks SET stage = ? WHERE id = ?").bind(stage, p.id).run();
        for (const x of way[from]) await put(x);
        const moved = await put(to).then(() => true, () => false);
        expect(moved, `${from}>${to}`).toBe(allowed.has(`${from}>${to}`));
        expect(await stageOf(p)).toBe(moved ? to : from);
      }
    await expect(db.prepare("UPDATE playbooks SET spec_json = '{}'").run()).rejects.toThrow("never changes");
    await expect(db.prepare("INSERT INTO playbooks (id, version, user_id, name, symbol, spec_json, created_by, created_at, stage) VALUES ('play_x', 1, ?, 'x', 'SOL', '{}', 'x', 0, 'paper')").bind(U).run()).rejects.toThrow("starts at test");
  });

  // MN-LP-2 and 3, exhaustive over the stages, asked of the database with no service in front of it.
  it("lets a run in only after a pass, and a kept test only while testing", async () => {
    const { s } = world();
    const way: Record<Stage, Stage[]> = { test: [], validating: ["validating"], failed: ["validating", "failed"], paper: ["validating", "paper"], live: ["validating", "paper", "live"] };
    for (const [n, stage] of STAGES.entries()) {
      const p = await save(s, fileOf(n + 1));
      for (const x of way[stage]) await db.prepare("UPDATE playbooks SET stage = ? WHERE id = ?").bind(x, p.id).run();
      const run = db.prepare("INSERT INTO deployments (id, user_id, playbook_id, playbook_version, mode, venue_account, program_json, policy_json, status, state_json, created_at) VALUES (?, ?, ?, 1, 'paper', NULL, '{}', '{}', 'active', '{}', 0)").bind(`dep_${stage}`, U, p.id);
      expect(await run.run().then(() => true, () => false), stage).toBe(stage === "paper" || stage === "live");
      const kept = db.prepare("INSERT INTO playbook_tests (id, user_id, playbook_id, version, program, fingerprint, summary_json, result_json, created_at, last_at) VALUES (?, ?, ?, 1, 'squire', 'x', '{}', '{}', 0, 0)").bind(`test_${stage}`, U, p.id);
      expect(await kept.run().then(() => true, () => false), stage).toBe(stage === "test");
    }
  });

  // MN-LP-1 to 4 against a reference: a list of versions, each a stage and the tests it was given.
  it("opens and closes what it should, whatever is tried in whatever order", async () => {
    interface Model { versions: { stage: Stage; tests: number }[] }
    type Real = ReturnType<typeof world> & { id: string };
    type Step = { readonly do: "new" | "test" | "vary" | "sweep" | "optimise" | "match" | "pass" | "miss" | "paper" | "basket" | "replay" | "copy"; readonly on: number };
    const act = async (x: Step, m: Model, r: Real): Promise<void> => {
      const at = x.on % m.versions.length;
      const v = m.versions[at];
      if (v === undefined) return;
      const p = { id: r.id, version: at + 1 };
      const playbook = text(p);
      const open = v.stage === "test";
      const runs = v.stage === "paper" || v.stage === "live";
      let got: boolean;
      let want: boolean;
      switch (x.do) {
        case "new":
          await save(r.s, fileOf(m.versions.length + 1), r.id);
          m.versions.push({ stage: "test", tests: 0 });
          [got, want] = [true, true];
          break;
        case "test":
          [got, want] = [(await backtest(r.s, { playbook })).ok, open];
          if (open) v.tests = 1; // The same test on the same bars is one entry.
          break;
        case "vary":
          [got, want] = [(await backtest(r.s, { playbook, params: { length: 5 } })).ok, open];
          break;
        case "copy":
          [got, want] = [(await backtest(r.s, { draft: fileOf(at + 1) })).ok, open];
          break;
        case "sweep":
          [got, want] = [(await r.s.sweep(U, SweepInput.parse({ playbook }))).ok, open];
          break;
        case "optimise":
          [got, want] = [(await r.evidence.optimise(U, OptimiseInput.parse({ playbook, tests: 18 }))).ok, open];
          break;
        case "match":
          [got, want] = [(await r.s.match(U, MatchInput.parse({ playbook }))).ok, open];
          break;
        case "pass":
        case "miss":
          [got, want] = [(await prove(r.s, p, x.do === "pass")).ok, !runs];
          if (!runs) v.stage = x.do === "pass" ? "paper" : "failed";
          break;
        case "paper":
        case "basket": {
          const before = (await r.s.deployments(U)).length;
          const legs = [{ playbook, weight_pct: 100 }];
          const done = x.do === "paper" ? await r.s.start(U, StartDeploymentInput.parse({ playbook })) : await r.s.startProduct(U, ProductInput.parse({ legs }));
          const full = before >= 5;
          [got, want] = [done.ok, runs && !full];
          expect(await r.s.deployments(U)).toHaveLength(before + (done.ok ? 1 : 0));
          break;
        }
        case "replay": {
          const first = (await seen(r.history, p)).find((q) => q.version === p.version)?.tests[0];
          if (first === undefined) return;
          const back = get(z.object({ replay: z.object({ same: z.boolean() }) }), await r.history.open(U, OpenTestInput.parse({ test: first.id, replay: true })));
          [got, want] = [back.replay.same, true];
        }
      }
      expect(got, `${x.do} on ${v.stage}`).toBe(want);
      expect((await seen(r.history, p)).map((q) => ({ stage: q.stage, tests: q.tests.length })).reverse()).toEqual(m.versions);
    };
    const step = fc.record({ do: fc.constantFrom("new", "test", "vary", "sweep", "optimise", "match", "pass", "miss", "paper", "basket", "replay", "copy"), on: fc.nat() });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 8, maxLength: 22, size: "max" }), async (steps) => {
        db.close();
        await fresh();
        const r = world();
        const { id } = await save(r.s);
        const m: Model = { versions: [{ stage: "test", tests: 0 }] };
        for (const x of steps) await act(x, m, { ...r, id });
      }),
      { numRuns: 25 },
    );
  });

  // MN-LP-1 and 3 under every order the database answers in.
  it("keeps no test from after the lock, and one pass, when a test and two validations race", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (sch) => {
        db.close();
        await fresh();
        const { s } = world();
        const p = await save(s);
        // Each question this path asks the database waits its turn; batches run whole, as D1 runs them.
        const wait = () => sch.schedule(Promise.resolve());
        const late = (st: ReturnType<SqlDb["prepare"]>): ReturnType<SqlDb["prepare"]> => ({ bind: (...v) => late(st.bind(...v)), first: async () => (await wait(), st.first()), all: async () => (await wait(), st.all()), run: async () => (await wait(), st.run()) });
        const batched = /playbook_tests|playbook_proofs|stage = CASE|SET stage = \?/;
        const real: SqlDb = { prepare: (q) => (batched.test(q) ? db.prepare(q) : late(db.prepare(q))), batch: async (list) => (await wait(), db.batch(list)) };
        const x = world(real).s;
        garuda.rising = true;
        const all = Promise.all([backtest(x, { playbook: text(p) }), x.prove(U, { playbook: p, program: "squire" }), x.prove(U, { playbook: p, program: "squire" })]);
        await sch.waitFor(all);
        const [tested, a, b] = await all;
        garuda.rising = false;
        expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
        expect(await stageOf(p)).toBe("paper");
        const n = z.object({ n: z.number() });
        expect(n.parse(await db.prepare("SELECT COUNT(*) AS n FROM playbook_tests").first()).n).toBe(tested.ok ? 1 : 0);
        expect(n.parse(await db.prepare("SELECT COUNT(*) AS n FROM playbook_proofs").first()).n).toBe(1);
      }),
      { numRuns: 60 },
    );
  });

  it("a crash while a validation is kept leaves it locked and unproven, and it can be validated then", async () => {
    for (const after of [0, 1]) {
      const { s, history } = world();
      const p = await save(s, fileOf(after + 1));
      db.failNextBatchAfter(after);
      await expect(prove(s, p, true)).rejects.toThrow("injected crash");
      expect((await seen(history, p))[0]).toMatchObject({ stage: "validating", validations: [] });
      expect((await backtest(s, { playbook: text(p) })).ok).toBe(false);
      expect((await s.start(U, StartDeploymentInput.parse({ playbook: text(p) }))).ok).toBe(false);
      expect((await prove(s, p, true)).ok).toBe(true);
      expect(await stageOf(p)).toBe("paper");
    }
  });

  it("does not lock a version whose validation could not begin", async () => {
    const { s } = world();
    const p = await save(s);
    expect((await s.prove(U, { playbook: p, program: "nope" })).ok).toBe(false);
    expect((await s.prove(OTHER, { playbook: p, program: "squire" })).ok).toBe(false);
    expect(await stageOf(p)).toBe("test");
  });

  it("runs only on the account it passed on, and cannot be saved again as it is", async () => {
    const { s } = world();
    const p = await save(s);
    await prove(s, p, true, "knight");
    expect(await s.start(U, StartDeploymentInput.parse({ playbook: text(p), program: "squire" }))).toMatchObject({ ok: false, error: { path: "program" } });
    expect(await s.start(U, StartDeploymentInput.parse({ playbook: text(p) }))).toMatchObject({ ok: true, value: { program: "Knight" } });
    for (const id of [p.id, null]) expect(await s.create(U, { ...fileOf(1), params: { length: 3 } }, "test", id)).toMatchObject({ ok: false, error: { message: `this is ${text(p)} as it stands, and that version is locked` } });
    expect((await s.create(U, { ...fileOf(1), params: { length: 4 } }, "test", p.id)).ok).toBe(true);
    // Someone else's copy is their own.
    expect((await s.create(OTHER, fileOf(1), "test", null)).ok).toBe(true);
  });
});

describe("the history of a strategy", () => {
  it("opens a test as it was shown, replays it, and says when it no longer matches", async () => {
    const { s, history } = world();
    const p = await save(s);
    garuda.rising = true;
    const shown = get(z.looseObject({ result: z.unknown(), fingerprint: z.string() }), await backtest(s, { playbook: text(p) }));
    await backtest(s, { playbook: text(p) });
    const kept = (await seen(history, p))[0]?.tests ?? [];
    expect(kept).toMatchObject([{ times: 2, replayable: true }]);
    await prove(s, p, true);
    garuda.rising = true;
    const test = kept[0]?.id ?? "";
    expect(get(z.looseObject({}), await history.open(U, OpenTestInput.parse({ test })))).toMatchObject({ result: shown.result, fingerprint: shown.fingerprint, replay: null });
    expect(get(z.looseObject({}), await history.open(U, OpenTestInput.parse({ test, replay: true })))).toMatchObject({ replay: { same: true } });
    // MN-LP-4: nothing moved, and nothing was added.
    expect((await seen(history, p))[0]).toMatchObject({ stage: "paper", tests: kept });
    // MN-LP-5
    expect(await history.open(OTHER, OpenTestInput.parse({ test }))).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await history.versions(OTHER, HistoryInput.parse({ playbook: p.id }))).toMatchObject({ ok: false, error: { code: "not_found" } });
    // Other prices than the ones it used: said, not hidden.
    garuda.rising = false;
    expect(get(z.looseObject({}), await history.open(U, OpenTestInput.parse({ test, replay: true })))).toMatchObject({ replay: { same: false, bars: [{ same: false }] } });
    await db.prepare("UPDATE playbook_tests SET record_json = NULL").run();
    expect(get(z.looseObject({}), await history.open(U, OpenTestInput.parse({ test, replay: true })))).toMatchObject({ replay: { same: false } });
  });

  it("lists every version newest first, or the one asked for", async () => {
    const { s, history } = world();
    const p = await save(s);
    await prove(s, p, false);
    await save(s, fileOf(2), p.id);
    expect((await seen(history, p)).map((v) => [v.version, v.stage, v.validations.length])).toEqual([[2, "test", 0], [1, "failed", 1]]);
    expect(get(History, await history.versions(U, HistoryInput.parse({ playbook: text(p) }))).versions.map((v) => v.version)).toEqual([1]);
    expect((await history.versions(U, HistoryInput.parse({ playbook: `${p.id}@9` }))).ok).toBe(false);
  });

  it("keeps the newest hundred tests of a version, and leaves other versions' alone", async () => {
    const { s } = world();
    const [a, b] = [await save(s), await save(s, fileOf(2))];
    const dao = newPlaybookDao(db);
    const put = (p: Ref, n: number) => dao.saveTest({ id: `test_${p.id}${String(n)}`, userId: U, playbookId: p.id, version: 1, program: "squire", fingerprint: String(n), summaryJson: "{}", resultJson: "{}", recordJson: null, at: n });
    await put(b, 0);
    for (let n = 0; n < KEPT_TESTS + 3; n += 1) expect(await put(a, n)).toBe(true);
    const mine = await dao.tests(U, a.id);
    expect([mine.length, mine[0]?.fingerprint, mine.at(-1)?.fingerprint]).toEqual([KEPT_TESTS, String(KEPT_TESTS + 2), "3"]);
    expect(await dao.tests(U, b.id)).toHaveLength(1);
  });
});

describe("the change to a database already in use", () => {
  it("gives every version the stage its validations had earned, and lets running runs go on", () => {
    const old = new DatabaseSync(":memory:");
    const dir = new URL("../../migrations/", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const run = (f: string) => old.exec(readFileSync(new URL(f, dir), "utf8"));
    files.filter((f) => f < "0021").forEach(run);
    old.exec("INSERT INTO users (id, created_at) VALUES ('u', 0)");
    const proof = (id: string, program: string, passed: number, at: number) => old.prepare("INSERT INTO playbook_proofs (id, user_id, playbook_id, version, program, policy_json, passed, opened, result_json, created_at) VALUES (?, 'u', ?, 1, ?, '{}', ?, 1, '{}', ?)").run(`${id}${program}${String(at)}`, id, program, passed, at);
    const dep = (id: string, mode: string) => old.prepare("INSERT INTO deployments (id, user_id, playbook_id, playbook_version, mode, connection_id, venue_account, program_json, policy_json, status, state_json, created_at) VALUES (?, 'u', ?, 1, ?, ?, ?, '{}', '{}', 'active', '{}', 0)").run(`d${id}`, id, mode, mode === "paper" ? null : "c", mode === "paper" ? null : id);
    old.exec("INSERT INTO venue_connections (id, user_id, label, mode, tier, venue_account, personal, sealed_key, hint, created_at) VALUES ('c', 'u', '', 'live', '', '', 1, '', '', 0)");
    for (const id of ["new", "miss", "pass", "lost", "two", "live"]) old.prepare("INSERT INTO playbooks (id, version, user_id, name, symbol, spec_json, created_by, created_at) VALUES (?, 1, 'u', '', '', '{}', '', 0)").run(id);
    dep("new", "paper");
    proof("miss", "squire", 0, 1);
    proof("pass", "squire", 0, 1);
    proof("pass", "squire", 1, 2);
    proof("lost", "squire", 1, 1);
    proof("lost", "squire", 0, 2);
    proof("two", "knight", 1, 1);
    proof("two", "squire", 0, 2);
    proof("live", "squire", 1, 1);
    dep("live", "live");
    files.filter((f) => f >= "0021").forEach(run);
    expect(old.prepare("SELECT id, stage, stage_program AS p FROM playbooks").all().map((r) => Object.values(z.record(z.string(), z.string().nullable()).parse(r)).map((v) => v ?? "").join(" ")).sort()).toEqual(["live live squire", "lost failed squire", "miss failed squire", "new test ", "pass paper squire", "two paper knight"]);
    expect(old.prepare("SELECT COUNT(*) AS n FROM deployments WHERE status = 'active'").get()).toMatchObject({ n: 2 });
    old.close();
  });
});
