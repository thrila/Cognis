import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeGaruda, HOUR } from "../../test/fake-garuda.js";
import { pass } from "../../test/stages.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { OPERATIONS } from "../controller/operations.js";
import { EXAMPLE_PLAYBOOK } from "../core/playbook.js";
import { seededRandom } from "../core/random.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { newVault, type Vault } from "../platform/vault.js";
import { STAGES } from "../dao/playbooks.js";
import { ExecutionRepository } from "../repository/execution.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { ExecutionService, newAccountReads, StartDeploymentInput } from "./execution.js";
import { Executor } from "./executor.js";
import { LifecycleService, PhasesInput, RestartInput, VariablesInput } from "./lifecycle.js";
import { MarketStore } from "./market-store.js";

const U = "usr_aaaaaaaaaa";
const OTHER = "usr_bbbbbbbbbb";
const FILE = { source: `name = "Always"
timeframe = "1h"
universe = ["SOL"]
length = param(3, min=2, max=10)
eager = param(True)

def on_bar():
    if eager and close > 0 and sma(close, length) > 0:
        go_long(stop=2, target=4)
` };

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let garuda: FakeGaruda;
let vault: Vault;
let s: ExecutionService;
let x: Executor;
let life: LifecycleService;
let seed = 1n;

beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(20_000 * 86_400_000 + HOUR);
  garuda = new FakeGaruda(clock);
  const v = await newVault("ab".repeat(32));
  if (v === null) throw new Error("vault");
  vault = v;
  for (const u of [U, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  const data = { rules: garuda.rules, markets: garuda.markets, live: (m: string, t: string) => garuda.candles(m, t, 0, clock.now()), window: (m: string, t: string) => garuda.candles(m, t, 0, clock.now()) };
  const deps = { repo: new ExecutionRepository(db), venue: garuda, data, store: new MarketStore(new MarketStoreDao(db), data, garuda, clock), vault, clock, random: () => seededRandom(seed++), notify: { system: () => Promise.resolve("ntf_aaaaaaaaaa") }, refCode: null, reads: newAccountReads(clock), wake: () => undefined, token: () => `t${String(seed++)}` };
  s = new ExecutionService(deps);
  x = new Executor(deps);
  life = new LifecycleService(s);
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
const save = async (spec: unknown = FILE, id: string | null = null) => get(z.object({ playbook: z.string() }), await s.create(U, spec, "test", id)).playbook;
const Started = z.object({ deployment: z.string() });
const start = async (playbook: string, over: object = {}) => get(Started, await s.start(U, StartDeploymentInput.parse({ playbook, ...over }))).deployment;
const again = (deployment: string, user = U) => life.restart(user, RestartInput.parse({ deployment }));
const step = async (id: string) => {
  clock.advance(60_000);
  await x.tick(id);
};
const finish = async (id: string) => {
  await s.stop(U, id);
  await step(id);
  await step(id);
};
const Phases = z.object({ playbook: z.string(), next: z.string(), phases: z.array(z.object({ name: z.string(), state: z.string(), says: z.string(), tools: z.array(z.string()) })), variables: z.array(z.object({ name: z.string(), value: z.unknown(), min: z.number().optional(), max: z.number().optional() })), runs: z.array(z.object({ id: z.string(), status: z.string() })) });
const phases = async (playbook: string) => get(Phases, await life.phases(U, PhasesInput.parse({ playbook })));
const states = async (playbook: string) => (await phases(playbook)).phases.map((p) => p.state);

describe("a strategy's phases", () => {
  it("say where it stands at every point, and name only tools there are", async () => {
    const p = await save();
    const first = await phases(p);
    expect(first.phases.map((q) => q.name)).toEqual(["build", "test", "validate", "paper", "live"]);
    expect(first.phases.map((q) => q.state)).toEqual(["done", "now", "waiting", "waiting", "waiting"]);
    expect([first.next, first.runs]).toEqual(["run_validation", []]);
    expect(first.variables).toEqual([{ name: "length", value: 3, min: 2, max: 10 }, { name: "eager", value: true }]);

    const ref = { id: p.split("@")[0] ?? "", version: 1 };
    await s.prove(U, { playbook: ref, program: "squire" });
    expect(await states(p)).toEqual(["done", "done", "failed", "waiting", "waiting"]);

    const winner = await save({ ...FILE, source: FILE.source.replace("Always", "Winner") });
    garuda.rising = true;
    await s.prove(U, { playbook: { id: winner.split("@")[0] ?? "", version: 1 }, program: "squire" });
    garuda.rising = false;
    expect(await states(winner)).toEqual(["done", "done", "done", "now", "waiting"]);
    const id = await start(winner);
    const running = await phases(winner);
    expect(running.phases[3]).toMatchObject({ state: "now", says: "Running" });
    expect(running.phases[3]?.tools).toContain("stop_deployment");
    expect(running.runs).toMatchObject([{ id, status: "active" }]);
    expect(running.next).toContain("get_deployment");
    // Another version, and another person, have their own.
    await save({ ...FILE, source: FILE.source.replace("Always", "Second") }, winner.split("@")[0] ?? "");
    expect((await phases(`${winner.split("@")[0] ?? ""}@2`)).runs).toEqual([]);
    expect(await life.phases(OTHER, PhasesInput.parse({ playbook: winner }))).toMatchObject({ ok: false, error: { code: "not_found" } });

    const tools = new Set(OPERATIONS.map((o) => o.name));
    for (const q of [...first.phases, ...running.phases]) for (const t of q.tools) expect(tools.has(t), t).toBe(true);
  });
  it("call live the person's own to start once everything else is done", async () => {
    const p = "play_aaaaaaaaaa@1";
    const at = async (tradable: boolean, runs: object[]) => {
      const run = { playbook: p, program: "Squire", starting: "1", equity: "1", created_at: 0, ended_at: null };
      const l = new LifecycleService({ get: () => Promise.resolve({ ok: true, value: { id: "play_aaaaaaaaaa", version: 1, name: "A", stage: "paper", universe: ["SOL"], timeframe: "1h", older: true, spec: EXAMPLE_PLAYBOOK } }), readiness: () => Promise.resolve({ ok: true, value: { program: "squire", validation: {}, paper: { passed: tradable }, tradable, next: "n" } }), deployments: () => Promise.resolve(runs.map((r) => ({ id: "dep_aaaaaaaaaa", ...run, ...r }))), create: s.create.bind(s), restart: s.restart.bind(s) });
      return get(Phases, await l.phases(U, PhasesInput.parse({ playbook: p }))).phases.slice(3).map((q) => `${q.state}: ${q.says}`);
    };
    expect(await at(true, [])).toEqual(["done: Paper trial passed", "yours: Ready. Only the user can start it, in the web app"]);
    expect(await at(true, [{ mode: "live", status: "active" }])).toEqual(["done: Paper trial passed", "now: Running"]);
    expect(await at(true, [{ mode: "live", status: "stopped" }])).toEqual(["done: Paper trial passed", "yours: Ready. Only the user can start it, in the web app"]);
    expect(await at(false, [{ mode: "live", status: "stopping" }])).toEqual(["now: Ready to start its paper trial", "now: Running"]);
  });
});

describe("changing variables", () => {
  const set = (playbook: string, change: object, save_ = true, user = U) => life.setVariables(user, "test", VariablesInput.parse({ playbook, set: change, save: save_ }));
  it("saves the next version and leaves the one it came from alone", async () => {
    const p = await save();
    const before = await s.get(U, { id: p.split("@")[0] ?? "", version: 1 });
    const r = get(z.object({ from: z.string(), saved: z.object({ playbook: z.string() }), variables: z.array(z.object({ name: z.string(), value: z.unknown(), changed: z.boolean() })) }), await set(p, { length: { value: 20, max: 80 } }));
    expect([r.from, r.saved.playbook]).toEqual([p, p.replace("@1", "@2")]);
    expect(r.variables).toMatchObject([{ name: "length", value: 20, max: 80, changed: true }, { name: "eager", value: true, changed: false }].map(({ max: _m, ...v }) => v));
    expect(await s.get(U, { id: p.split("@")[0] ?? "", version: 1 })).toEqual(before);
    expect((await phases(p.replace("@1", "@2"))).variables[0]).toEqual({ name: "length", value: 20, min: 2, max: 80 });
  });
  it("carries the values a version was saved with, and can give the draft without saving", async () => {
    const p = await save({ ...FILE, params: { length: 7, eager: false } });
    const r = get(z.object({ saved: z.null(), draft: z.object({ source: z.string(), params: z.record(z.string(), z.unknown()) }) }), await set(p, { length: { max: 30 } }, false));
    expect(r.draft.source).toContain("length = param(7, min=2, max=30, step=1)");
    expect(r.draft.params).toEqual({ eager: false });
    expect(await s.get(U, { id: p.split("@")[0] ?? "", version: 2 })).toMatchObject({ ok: false });
  });
  it("refuses what the file would refuse, an older playbook, and someone else's", async () => {
    const p = await save();
    expect(await set(p, { length: { value: 99 } })).toMatchObject({ ok: false, error: { code: "invalid_input", message: "the default is outside its own bounds" } });
    expect(await set(p, { nope: { value: 1 } })).toMatchObject({ ok: false, error: { path: "set" } });
    expect(await set(await save(EXAMPLE_PLAYBOOK), { stop: { value: 1 } })).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await set(p, { length: { value: 4 } }, true, OTHER)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(VariablesInput.safeParse({ playbook: p, set: {} }).success).toBe(false);
    expect(VariablesInput.safeParse({ playbook: p, set: { length: {} } }).success).toBe(false);
  });
});

describe("running again", () => {
  const Detail = z.looseObject({ playbook: z.string(), program: z.string(), policy: z.unknown(), mode: z.string(), equity: z.string(), orders: z.array(z.unknown()), status: z.string(), created_at: z.number() });
  const look = async (id: string) => get(Detail, await s.deployment(U, id));

  it("starts the same version, limits and guardrails afresh, and leaves the old run as it was", async () => {
    const p = await save();
    await pass(db, p, "knight");
    const id = await start(p, { program: "knight", policy: { risk_per_trade_bps: 40, daily_stop_bps: 200, drawdown_stop_bps: 400, max_leverage_x100: 200, max_trades_per_day: 3, max_losses_in_row: 2, daily_profit_cap_bps: 300 } });
    await step(id);
    expect(await again(id)).toMatchObject({ ok: false, error: { code: "conflict" } });
    await finish(id);
    await save({ ...FILE, source: FILE.source.replace("Always", "Newer") }, p.split("@")[0] ?? "");
    const old = await look(id);
    expect([old.status, old.orders.length]).toEqual(["stopped", 2]);
    const next = get(z.object({ deployment: z.string(), again_from: z.string() }), await again(id));
    expect(next.again_from).toBe(id);
    const now = await look(next.deployment);
    expect(now).toMatchObject({ playbook: p, program: old.program, policy: old.policy, mode: "paper", status: "active", orders: [], equity: "10000.00" });
    expect(await look(id)).toEqual(old);
    expect(await again(id, OTHER)).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("on a sandbox account never runs beside another run there", async () => {
    garuda.mode = "sandbox";
    const { id: connection } = get(z.object({ id: z.string() }), await s.connect(U, { label: "mine", key: "gks_supersecretvalue1234" }));
    const p = await save();
    await pass(db, p);
    const first = await start(p, { mode: "sandbox", connection });
    await finish(first);
    const [a, b] = await Promise.all([again(first), again(first)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].find((r) => !r.ok)).toMatchObject({ error: { code: "conflict" } });
  });

  // MN-LC-1: whatever state a live run is in, no tool starts it again, and none takes "live".
  it("never starts a live run", async () => {
    garuda.mode = "sandbox";
    const { id: connection } = get(z.object({ id: z.string() }), await s.connect(U, { label: "mine", key: "gks_supersecretvalue1234" }));
    const p = await save();
    await pass(db, p);
    const id = await start(p, { mode: "sandbox", connection });
    await finish(id);
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("stopped", "passed", "breached"), async (status) => {
        await db.prepare("UPDATE deployments SET mode = 'live', status = ? WHERE id = ?").bind(status, id).run();
        const before = (await s.deployments(U)).length;
        expect(await again(id)).toMatchObject({ ok: false, error: { code: "conflict" } });
        expect(await s.deployments(U)).toHaveLength(before);
      }),
      { numRuns: 8 },
    );
    expect(StartDeploymentInput.safeParse({ playbook: p, mode: "live" }).success).toBe(false);
    expect(OPERATIONS.map((o) => o.name).filter((t) => t.includes("live") && !["list_live", "watch_live"].includes(t) && /deploy|start_live|go_live/.test(t))).toEqual([]);
  });
});

describe("each phase, in every state it can be in", () => {
  // Exhaustive over what the phases are made from: validated or not, passed or not, and what is running.
  it("says one thing, offers the tools for it, and never a way to start live", async () => {
    const p = "play_aaaaaaaaaa@1";
    const spec = { source: FILE.source, params: {} };
    for (const stage of STAGES)
      for (const paper of [null, { passed: false }, { passed: true }])
        for (const tradable of [false, true])
          for (const paperRun of [null, "active", "stopping", "stopped"])
            for (const liveRun of [null, "active", "stopping", "stopped"]) {
              const run = (mode: string, status: string, n: number) => ({ id: `dep_${String(n).repeat(10)}`, playbook: p, mode, status, program: "Squire", starting: "1", equity: "1", created_at: 0, ended_at: null });
              const runs = [...(paperRun === null ? [] : [run("paper", paperRun, 2)]), ...(liveRun === null ? [] : [run("live", liveRun, 3)]), { ...run("paper", "active", 4), playbook: "play_aaaaaaaaaa@2" }];
              const l = new LifecycleService({ get: () => Promise.resolve({ ok: true, value: { id: "play_aaaaaaaaaa", version: 1, name: "A", stage, universe: ["SOL", "ETH"], timeframe: "1h", older: false, spec } }), readiness: () => Promise.resolve({ ok: true, value: { program: "squire", validation: null, paper, tradable, next: "ask readiness" } }), deployments: () => Promise.resolve(runs), create: s.create.bind(s), restart: s.restart.bind(s) });
              const got = get(Phases, await l.phases(U, PhasesInput.parse({ playbook: p })));
              const on = (status: string | null): boolean => status === "active" || status === "stopping";
              const [passed, trial, running, live] = [stage === "paper" || stage === "live", paper?.passed === true, on(paperRun), on(liveRun)];
              const say = got.phases.map((q) => `${q.state}: ${q.says}`);
              expect(say).toEqual([
                "done: Version 1, 2 variables, SOL, ETH on 1h bars",
                stage === "test" ? "now: Try it on past prices, then try other values. Each backtest is kept" : "done: Closed since validation began. Its tests can be read and replayed",
                {
                  test: "waiting: Validating closes its tests for good",
                  validating: "now: Being validated. If it was cut off, run it again",
                  failed: "failed: Did not pass on squire. Save a new version, or validate it again later",
                  paper: "done: Passed on squire",
                  live: "done: Passed on squire",
                }[stage],
                trial ? "done: Paper trial passed" : running ? "now: Running" : passed ? "now: Ready to start its paper trial" : "waiting: Opens after a passed validation",
                live ? "now: Running" : tradable ? "yours: Ready. Only the user can start it, in the web app" : "waiting: Opens after a passed validation and paper trial",
              ]);
              const watching = ["tighten_guardrails", "stop_deployment"];
              expect(got.phases.map((q) => q.tools)).toEqual([
                ["get_playbook", "set_variables", "create_playbook", "inspect_playbook"],
                stage === "test" ? ["backtest_playbook", "optimize_playbook", "sweep_playbook", "match_programs", "run_scenario", "list_backtests"] : ["list_backtests", "get_backtest", "run_scenario", "set_variables"],
                passed ? [] : ["run_validation"],
                running ? ["get_deployment", "get_strategy_log", ...watching] : passed ? ["start_deployment", "restart_deployment"] : [],
                live ? ["get_deployment", ...watching] : [],
              ]);
              expect(got.next).toBe(running && !trial ? "get_deployment shows how the run is going" : "ask readiness");
              expect(got.runs.map((r) => r.status)).toEqual([paperRun, liveRun].filter((v) => v !== null));
            }
  });
});
