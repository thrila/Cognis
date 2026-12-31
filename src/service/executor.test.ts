import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeGaruda, HOUR, tier, TIERS, type Reply } from "../../test/fake-garuda.js";
import { pass } from "../../test/stages.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { defaultPolicy } from "../core/guardrails.js";
import { EXAMPLE_PLAYBOOK } from "../core/playbook.js";
import { seededRandom } from "../core/random.js";
import type { SqlDb, SqlStatement } from "../dao/db.js";
import { fixedClock } from "../platform/clock.js";
import { newVault, type Vault } from "../platform/vault.js";
import { ExecutionRepository } from "../repository/execution.js";
import { TIMEFRAMES } from "../model/venue.js";
import { AFFILIATE_NOTE, ExecutionService, forwardMs, LIVE_CONFIRMATION, newAccountReads, newMarketData, READ_MS, usd } from "./execution.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { MarketStore } from "./market-store.js";
import { StrategyLogService } from "./strategy-log.js";
import { StrategyLogRepository } from "../repository/strategy-log.js";
import { Executor, type ExecutorDeps, LEASE_MS, SETTLE_MS } from "./executor.js";

const T0 = 20_000 * 86_400_000 + HOUR;
const KEY = "gks_supersecretvalue1234";
const ALWAYS = { ...EXAMPLE_PLAYBOOK, entry: { any: [{ metric: "price", op: ">", value: 0 }] } };
const SECRET = "ab".repeat(32);

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let garuda: FakeGaruda;
let vault: Vault;
let told: { title: string; body: string; severity: string }[];
let seed = 1n;

beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(T0);
  garuda = new FakeGaruda(clock);
  const v = await newVault(SECRET);
  if (v === null) throw new Error("vault");
  vault = v;
  told = [];
  for (const u of ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb"]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const U = "usr_aaaaaaaaaa";
const marketDeps = () => {
  const data = { rules: garuda.rules, markets: garuda.markets, live: (s: string, t: string) => garuda.candles(s, t, 0, clock.now()), window: (s: string, t: string) => garuda.candles(s, t, 0, clock.now()) };
  return { data, store: new MarketStore(new MarketStoreDao(db), data, garuda, clock) };
};
const deps = (over: SqlDb = db, refCode: string | null = null) => ({
  repo: new ExecutionRepository(over),
  venue: garuda,
  ...marketDeps(),
  vault,
  clock,
  random: () => seededRandom(seed++),
  notify: { system: (_u: string, n: { title: string; body: string; severity: string }) => (told.push(n), Promise.resolve("ntf_aaaaaaaaaa")) },
  refCode,
  reads: newAccountReads(clock),
  wake: () => undefined,
  token: () => `t${String(seed++)}`,
});
const Value = <T extends z.ZodType>(schema: T, r: { ok: boolean; value?: unknown; error?: unknown }): z.output<T> => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return schema.parse(r.value);
};
const ref = (text: string) => ({ id: text.split("@")[0] ?? "", version: Number(text.split("@")[1]) });
const Made = z.object({ playbook: z.string() });
const Started = z.object({ deployment: z.string() });
const Detail = z.object({ status: z.string(), status_reason: z.string().nullable(), equity: z.string(), position: z.object({ side: z.string(), size: z.string() }).nullable(), orders: z.array(z.object({ kind: z.string(), status: z.string(), pnl: z.string().nullable() })), events: z.array(z.object({ kind: z.string(), text: z.string() })) });

const save = async (s: ExecutionService, spec: unknown = ALWAYS, user = U) => ref(Value(Made, await s.create(user, spec, "test", null)).playbook);
/** Saved, and past its validation. */
const clear = async (s: ExecutionService, spec: unknown = ALWAYS, user = U) => {
  const p = await save(s, spec, user);
  await pass(db, p);
  return p;
};
const connect = async (s: ExecutionService, user = U) => Value(z.object({ id: z.string() }), await s.connect(user, { label: "mine", key: KEY })).id;
const Proved = z.object({ result: z.object({ passed: z.boolean(), reasons: z.array(z.string()), sealed: z.unknown() }), policy: z.object({ risk_per_trade_bps: z.number() }), times_sealed_piece_played: z.number() });
const Ready = z.object({ tradable: z.boolean(), next: z.string(), paper: z.object({ needs_ms: z.number(), runs: z.array(z.object({ passed: z.boolean(), closed_trades: z.number(), net_pnl: z.string(), fees: z.string(), waiting_for: z.array(z.string()) })) }).nullable() });
const validate = async (s: ExecutionService, p: ReturnType<typeof ref>, program = "squire") => {
  garuda.rising = true;
  const r = Value(Proved, await s.prove(U, { playbook: p, program }));
  garuda.rising = false;
  return r;
};
/** A forward paper run that takes one trade to its profit target. */
const forward = async (s: ExecutionService, x: Executor, p: ReturnType<typeof ref>) => {
  const id = Value(Started, await s.start(U, { playbook: p, mode: "paper", program: "squire" })).deployment;
  await step(x, id);
  const was = garuda.price;
  garuda.price = (was * 110n) / 100n;
  await step(x, id);
  garuda.price = was;
  return id;
};
/** Twelve hours of steps, as the executor would make them. */
const twelveHours = async (x: Executor, id: string) => {
  for (let i = 0; i < 73; i += 1) await step(x, id, 600_000);
};
const cleared = async (s: ExecutionService, p: ReturnType<typeof ref>, between: () => Promise<void> = () => Promise.resolve()) => {
  const x = new Executor(deps());
  expect((await validate(s, p)).result).toMatchObject({ passed: true });
  await between();
  const id = await forward(s, x, p);
  Value(z.unknown(), await s.stop(U, id));
  await step(x, id);
  // The equity points twelve hours of steps leave behind; `twelveHours` makes them for real.
  for (let i = 1; i <= 49; i += 1) await db.prepare("INSERT INTO execution_points (deployment_id, at, equity, start_of_day) VALUES (?, ?, '0', '0')").bind(id, clock.now() + i * 900_000).run();
  told.length = 0;
};
const live = async (s: ExecutionService, spec: unknown = ALWAYS) => {
  const p = await save(s, spec);
  const connection = await connect(s);
  await cleared(s, p);
  return Value(Started, await s.startLive(U, { playbook: p, connection, confirm: LIVE_CONFIRMATION })).deployment;
};
const look = async (s: ExecutionService, id: string) => Value(Detail, await s.deployment(U, id));
const step = async (x: Executor, id: string, wait = 60_000) => {
  clock.advance(wait);
  await x.tick(id);
};

describe("paper deployments", () => {
  it("open on a signal, close on the stop, and say so", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = Value(Started, await s.start(U, { playbook: await clear(s), mode: "paper", program: "squire" })).deployment;
    await step(x, id);
    expect((await look(s, id)).position).toMatchObject({ side: "long" });
    garuda.price = 98n * 100_000_000n;
    await step(x, id);
    const v = await look(s, id);
    expect(v.position).toBeNull();
    expect(v.orders.map((o) => `${o.kind} ${o.status}`).sort((a, b) => a.localeCompare(b))).toEqual(["close filled", "open filled"]);
    expect(Number(v.orders.find((o) => o.kind === "close")?.pnl)).toBeLessThan(0);
    expect(Number(v.equity)).toBeGreaterThan(4_900);
    expect(garuda.received).toEqual([]);
    expect(told.map((t) => t.body.startsWith("Simulated."))).toEqual([true, true]);
    // Cooling down: no second trade straight away.
    await step(x, id);
    expect((await look(s, id)).orders).toHaveLength(2);
  });

  it("stop on request, closing the trade first, and open nothing after", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = Value(Started, await s.start(U, { playbook: await clear(s), mode: "paper" })).deployment;
    await step(x, id);
    expect(await s.stop(U, id)).toMatchObject({ ok: true, value: { status: "stopping" } });
    await step(x, id, 0);
    await step(x, id);
    const v = await look(s, id);
    expect([v.status, v.position, v.orders.length]).toEqual(["stopped", null, 2]);
    expect(await x.running()).toBe(false);
  });

  it("deploymentFigures reports each run's recorded starting and equity in micro-USDC, only for its owner", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const p = await clear(s);
    const id = Value(Started, await s.start(U, { playbook: p, mode: "paper", program: "squire" })).deployment;
    // Before the first tick: no seen state yet, so starting and equity are the program's account size.
    expect(await s.deploymentFigures(U)).toEqual([{ id, name: "SOL dip buyer", mode: "paper", status: "active", createdAt: T0, symbol: "SOL", market: "SOL", own: true, starting: 5_000_000_000n, equity: 5_000_000_000n }]);
    expect(await s.deploymentFigures("usr_bbbbbbbbbb")).toEqual([]);
    await step(x, id);
    const [view] = await s.deployments(U);
    const [f] = await s.deploymentFigures(U);
    expect(f?.starting).toBe(5_000_000_000n);
    // The portfolio total is the same recorded equity the deployment view formats.
    expect(f?.equity).not.toBe(5_000_000_000n);
    expect(usd(f?.starting ?? 0n)).toBe(view?.starting);
    expect(usd(f?.equity ?? 0n)).toBe(view?.equity);
    expect(f?.symbol).toBe("SOL");
    // Reading it changes nothing and asks the venue for nothing.
    expect(garuda.received).toEqual([]);
  });

  it("are capped at five a user", async () => {
    const s = new ExecutionService(deps());
    const p = await clear(s);
    for (let i = 0; i < 5; i += 1) expect((await s.start(U, { playbook: p, mode: "paper" })).ok).toBe(true);
    expect(await s.start(U, { playbook: p, mode: "paper" })).toMatchObject({ ok: false, error: { code: "limit_reached" } });
  });
});

describe("validation and the forward run", () => {
  // MN-VAL-1, MN-VAL-4
  it("keeps the sealed piece shut when the tests lost, and counts each time it is played", async () => {
    const s = new ExecutionService(deps());
    const p = await save(s);
    const lost = Value(Proved, await s.prove(U, { playbook: p, program: "squire" }));
    expect(lost).toMatchObject({ result: { passed: false, sealed: null }, times_sealed_piece_played: 0 });
    expect(lost.result.reasons).toContain("The test pieces lost money after fees.");
    expect((await validate(s, p)).times_sealed_piece_played).toBe(1);
    const v2 = ref(Value(Made, await s.create(U, { ...ALWAYS, name: "two" }, "test", p.id)).playbook);
    expect((await validate(s, v2)).times_sealed_piece_played).toBe(2);
    expect((await s.prove("usr_bbbbbbbbbb", { playbook: p, program: "squire" })).ok).toBe(false);
    expect(await s.list(U)).toMatchObject([{ validated_on: "squire" }]);
  });

  // MN-VAL-2
  it("clears a version only after enough paper time, a closed trade and no loss after fees", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const p = await save(s);
    const ready = async () => Value(Ready, await s.readiness(U, { playbook: p, program: "squire" }));
    // MN-LP-2: no paper run from before the validation.
    expect(await s.start(U, { playbook: p, mode: "paper" })).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await ready()).toMatchObject({ tradable: false, next: "run_validation", paper: null });
    clock.advance(1);
    await validate(s, p);
    expect((await ready()).paper?.runs).toEqual([]);
    const id = await forward(s, x, p);
    const short = await ready();
    expect(short.paper?.runs[0]).toMatchObject({ passed: false, closed_trades: 1, waiting_for: ["It has not run long enough."] });
    expect(Number(short.paper?.runs[0]?.fees)).toBeGreaterThan(0);
    expect(short.tradable).toBe(false);
    // Twelve hours pass, but the worker was only seen at the end: an outage is not paper time.
    await step(x, id, 12 * HOUR);
    expect((await ready()).tradable).toBe(false);
    await twelveHours(x, id);
    expect(await ready()).toMatchObject({ tradable: true });
    // MN-VAL-5: a pass is final, and asking again takes nothing away.
    expect(await s.prove(U, { playbook: p, program: "knight" })).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await ready()).toMatchObject({ tradable: true, paper: { runs: [{ passed: true, closed_trades: 1 }] } });
  });

  it("asks twelve hours of a fast playbook and six bars of a slow one", () => {
    expect(["5m", "1h", "4h"].map((t) => forwardMs(z.enum(TIMEFRAMES).parse(t)) / HOUR)).toEqual([12, 12, 24]);
  });

  // MN-GR-1
  // MN-KS-1, MN-KS-2: the size goes down for anyone, up only on the person's own route, and never past the
  // record or the guardrail. The next trade is the size that was set.
  it("sizes a run by its record: lowered by anyone, raised only by the person", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const Part = z.object({ bps: z.number(), usd: z.string() });
    const Sized = z.object({ sizing: z.object({ now: Part, supports: Part.nullable(), full_kelly: Part.nullable(), limit: Part, use: Part, say: z.string().nullable(), test_trades: z.number(), run_trades: z.number(), note: z.string() }), orders: z.array(z.object({ kind: z.string(), size: z.string() })) });
    const at = async (id: string) => Value(Sized, await s.deployment(U, id));
    const fresh = Value(Started, await s.start(U, { playbook: await clear(s), mode: "paper" })).deployment;
    expect((await at(fresh)).sizing).toMatchObject({ now: { bps: 50, usd: "25.00" }, supports: null, full_kelly: null, use: { bps: 10 }, say: "Too few trades to size.", test_trades: 0, run_trades: 0 });

    const p = await save(s, { ...ALWAYS, name: "Proven" });
    const { policy } = await validate(s, p);
    // The fake market is too even to size by, so the record is given a clear edge: 0.2 R a trade over 60.
    expect((await at(Value(Started, await s.start(U, { playbook: p, mode: "paper" })).deployment)).sizing).toMatchObject({ now: { bps: 10 }, supports: null, say: "The edge is not clear enough to size yet." });
    await db.prepare("UPDATE playbook_proofs SET result_json = json_set(result_json, '$.test', json('{\"trades\":60,\"wins\":36,\"expectancy_r\":0.2,\"sharpe_per_trade\":0.2}'))").run();
    const cap = 50;
    const id = Value(Started, await s.start(U, { playbook: p, mode: "paper", policy: { ...defaultPolicy(TIERS[1] ?? tier("x", "X", 1n, 1n)), ...policy, risk_per_trade_bps: cap } })).deployment;
    const { sizing } = await at(id);
    // MN-KS-4: it says what it rests on.
    expect(sizing).toMatchObject({ now: { bps: cap }, supports: { bps: cap }, limit: { bps: cap }, say: null, run_trades: 0 });
    expect(sizing.test_trades).toBeGreaterThanOrEqual(10);
    expect(sizing.note).toContain("sealed final test is left out");
    expect(sizing.note).toContain("never a size to use");
    const size = (risk_bps: number, self: boolean, who = U) => s.resize(who, { deployment: id, risk_bps }, self);
    expect(await size(cap + 1, true)).toMatchObject({ ok: false, error: { path: "risk_bps" } });
    expect(await size(cap, true)).toMatchObject({ ok: false });
    expect(await size(5, false, "usr_bbbbbbbbbb")).toMatchObject({ ok: false });
    expect(await size(5, false)).toMatchObject({ ok: true });
    expect((await at(id)).sizing.now.bps).toBe(5);
    expect(await size(6, false)).toMatchObject({ ok: false, error: { fix: "ask them to open the run and press the size button" } });
    const both = await Promise.all([size(4, false), size(3, false)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    await step(x, id);
    const small = Number((await at(id)).orders[0]?.size);
    garuda.price = 98n * 100_000_000n;
    await step(x, id);
    garuda.price = 100n * 100_000_000n;
    const lost = (await at(id)).sizing;
    expect(lost).toMatchObject({ run_trades: 1 });
    expect(await size(lost.use.bps, true)).toMatchObject({ ok: true });
    await step(x, id, 4 * HOUR);
    const next = (await at(id)).orders;
    expect(next).toHaveLength(3);
    expect(Number(next[0]?.size)).toBeGreaterThan(small * 1.5);
    // The guardrails are untouched, so a trial is still the one that was validated.
    expect(Value(z.object({ policy: z.object({ risk_per_trade_bps: z.number() }) }), await s.deployment(U, id)).policy.risk_per_trade_bps).toBe(cap);
    await s.stop(U, id);
    expect(await size(1, true)).toMatchObject({ ok: false });
  });

  it("lets a running deployment be tightened, never loosened, and stops counting it", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const p = await save(s);
    await validate(s, p);
    const id = await forward(s, x, p);
    const policy = async () => Value(z.object({ policy: z.object({ max_trades_per_day: z.number(), max_leverage_x100: z.number(), daily_stop_bps: z.number() }) }), await s.deployment(U, id)).policy;
    const was = await policy();
    expect(await s.tighten(U, { deployment: id, policy: { max_trades_per_day: 50, max_leverage_x100: 2_500 } })).toMatchObject({ ok: false, error: { path: "policy" } });
    // Two people at once: each field keeps the tighter of the two, or one is told to try again.
    const both = await Promise.all([s.tighten(U, { deployment: id, policy: { max_trades_per_day: 2, max_leverage_x100: 2_500 } }), s.tighten(U, { deployment: id, policy: { daily_stop_bps: 50 } })]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const now = await policy();
    expect(now.max_trades_per_day <= was.max_trades_per_day && now.daily_stop_bps <= was.daily_stop_bps && now.max_leverage_x100 === was.max_leverage_x100).toBe(true);
    expect((await look(s, id)).events.filter((e) => e.text.includes("tightened"))).toHaveLength(1);
    expect((await s.tighten("usr_bbbbbbbbbb", { deployment: id, policy: { max_trades_per_day: 1 } })).ok).toBe(false);
    await twelveHours(x, id);
    expect(Value(Ready, await s.readiness(U, { playbook: p, program: "squire" }))).toMatchObject({ tradable: false, paper: { runs: [] } });
    Value(z.unknown(), await s.stop(U, id));
    expect((await s.tighten(U, { deployment: id, policy: { max_trades_per_day: 1 } })).ok).toBe(false);
  });

  // MN-SW-1
  it("sweeps the bars before the seal only, and counts every test", async () => {
    const s = new ExecutionService(deps());
    const p = await save(s);
    garuda.rising = true;
    const Sweep = z.object({ tests_run: z.number(), luck_bar: z.number(), beats_luck: z.boolean(), markets: z.array(z.object({ bars: z.number(), to: z.number() })), tests: z.array(z.object({ t: z.number().nullable(), own: z.boolean(), trades: z.number(), stop_loss_pct: z.number() })) });
    const r = Value(Sweep, await s.sweep(U, { playbook: p, program: "squire" }));
    expect(r).toMatchObject({ tests_run: 9, luck_bar: 2.1, markets: [{ bars: 320 }] });
    expect(r.tests).toHaveLength(9);
    expect(r.tests.filter((t) => t.own)).toHaveLength(1);
    const ts = r.tests.map((t) => t.t ?? -Infinity);
    expect(ts).toEqual([...ts].sort((a, b) => b - a));
    expect(r.beats_luck).toBe((ts[0] ?? 0) > 2.1);
    const one = Value(z.object({ data: z.object({ bars: z.number(), to: z.number(), missing: z.number() }), regimes: z.array(z.object({ trades: z.number() })), result: z.object({ trades: z.number() }) }), await s.backtest(U, { playbook: p, program: "squire" }));
    expect(one.data).toMatchObject({ bars: 320, to: r.markets[0]?.to, missing: 0 });
    expect(one.regimes.reduce((n, g) => n + g.trades, 0)).toBeGreaterThanOrEqual(one.result.trades - 1);
    expect(await s.sweep(U, { playbook: p, program: "squire", symbols: ["A", "B", "C"], timeframes: ["1h", "4h"] })).toMatchObject({ ok: false, error: { path: "symbols" } });
    // A map: four requests, 144 different tests, one of them the playbook's own.
    const parts = await Promise.all([0, 1, 2, 3].map(async (map_part) => Value(Sweep, await s.sweep(U, { playbook: p, program: "squire", map_part }))));
    expect(parts.map((x) => x.tests_run)).toEqual([36, 36, 36, 36]);
    expect(parts.flatMap((x) => x.tests).filter((t) => t.own)).toHaveLength(1);
    expect(await s.sweep(U, { playbook: p, program: "squire", map_part: 0, symbols: ["A", "B"] })).toMatchObject({ ok: false, error: { path: "symbols" } });
    expect((await s.sweep("usr_bbbbbbbbbb", { playbook: p, program: "squire" })).ok).toBe(false);
  });

  it("does not clear a paper run that lost", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const p = await save(s);
    await validate(s, p);
    const id = Value(Started, await s.start(U, { playbook: p, mode: "paper", program: "squire" })).deployment;
    await twelveHours(x, id);
    Value(z.unknown(), await s.stop(U, id));
    await step(x, id);
    const r = Value(Ready, await s.readiness(U, { playbook: p, program: "squire" }));
    expect(r.tradable).toBe(false);
    expect(r.paper?.runs[0]?.waiting_for).toEqual(["It is down after fees."]);
  });
});

describe("live deployments", () => {
  // MN-EX-7
  it("start only with the typed words, a passed validation and paper run of that version, and a confirmed evaluation", async () => {
    const s = new ExecutionService(deps());
    const p = await save(s);
    const connection = await connect(s);
    const go = (confirm: string, playbook = p) => s.startLive(U, { playbook, connection, confirm });
    expect(await go("yes")).toMatchObject({ ok: false, error: { path: "confirm" } });
    expect(await go(LIVE_CONFIRMATION)).toMatchObject({ ok: false, error: { message: `${p.id}@1 has not been validated` } });
    // Passed on another account's rules: not this one's.
    const other = await save(s, { ...ALWAYS, name: "other" });
    await validate(s, other, "knight");
    expect(await go(LIVE_CONFIRMATION, other)).toMatchObject({ ok: false, error: { path: "connection" } });
    // Flat prices only cost fees: a failed validation does not open the door.
    Value(z.unknown(), await s.prove(U, { playbook: p, program: "squire" }));
    expect(await go(LIVE_CONFIRMATION)).toMatchObject({ ok: false, error: { message: `${p.id}@1 did not pass validation` } });
    await cleared(s, p, async () => {
      expect(await go(LIVE_CONFIRMATION)).toMatchObject({ ok: false, error: { fix: "start it on paper; get_readiness shows what is left" } });
    });
    // Looser guardrails than the validated ones are refused.
    expect(await s.startLive(U, { playbook: p, connection, confirm: LIVE_CONFIRMATION, policy: { ...defaultPolicy(TIERS[1] ?? tier("x", "x", 1n, 1n)), max_trades_per_day: 7 } })).toMatchObject({ ok: false, error: { path: "policy" } });
    // A new version has no validation of its own.
    const v2 = ref(Value(Made, await s.create(U, { ...ALWAYS, side: "short" }, "test", p.id)).playbook);
    expect((await go(LIVE_CONFIRMATION, v2)).ok).toBe(false);
    garuda.stage = "funded";
    expect(await go(LIVE_CONFIRMATION)).toMatchObject({ ok: false, error: { path: "connection" } });
    garuda.stage = "evaluation";
    // The tool table's own start refuses a live connection.
    expect(await s.start(U, { playbook: p, mode: "sandbox", connection })).toMatchObject({ ok: false, error: { path: "connection" } });
    expect((await go(LIVE_CONFIRMATION)).ok).toBe(true);
    // MN-EX-8
    expect(await go(LIVE_CONFIRMATION)).toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  // MN-EX-8, across users who both hold a key to one account.
  it("let one deployment run on a venue account, whoever starts it", async () => {
    const s = new ExecutionService(deps());
    garuda.mode = "sandbox";
    const starts: Promise<{ ok: boolean }>[] = [];
    for (const u of [U, "usr_bbbbbbbbbb"]) {
      const playbook = await clear(s, ALWAYS, u);
      const connection = await connect(s, u);
      starts.push(s.start(u, { playbook, mode: "sandbox", connection }), s.start(u, { playbook, mode: "sandbox", connection }));
    }
    expect((await Promise.all(starts)).filter((r) => r.ok)).toHaveLength(1);
  });

  // MN-EX-6
  it("run only the caller's own playbook on the caller's own connection", async () => {
    const s = new ExecutionService(deps());
    garuda.mode = "sandbox";
    const mine = await clear(s);
    const connection = await connect(s);
    const theirs = await clear(s, ALWAYS, "usr_bbbbbbbbbb");
    expect(await s.start("usr_bbbbbbbbbb", { playbook: mine, mode: "paper" })).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await s.start("usr_bbbbbbbbbb", { playbook: theirs, mode: "sandbox", connection })).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  // MN-EX-5
  it("store the key sealed, never show it, and open it only for its own row", async () => {
    const s = new ExecutionService(deps());
    const id = await connect(s);
    const rows = JSON.stringify((await db.prepare("SELECT * FROM venue_connections").all()).results);
    expect(rows).not.toContain("supersecret");
    expect(JSON.stringify(await s.connections(U))).not.toMatch(/supersecret|sealed|v1\./);
    const sealed = z.object({ sealed_key: z.string() }).parse(await db.prepare("SELECT sealed_key FROM venue_connections").first()).sealed_key;
    expect(await vault.open(sealed, `${U}:${id}`)).toContain(KEY);
    expect(await vault.open(sealed, `usr_bbbbbbbbbb:${id}`)).toBeNull();
    // Not the last character: some of its bits are unused, so changing it can change nothing.
    expect(await vault.open(sealed.replace(/[^.](?=.{9}$)/, (c) => (c === "A" ? "B" : "A")), `${U}:${id}`)).toBeNull();
    expect(await newVault("short")).toBeNull();
    expect(await s.disconnect(U, id)).toMatchObject({ ok: true });
    expect(JSON.stringify((await db.prepare("SELECT sealed_key FROM venue_connections").all()).results)).toBe('[{"sealed_key":""}]');
  });

  it("ask for the sign-up step only when a referral code is set, and record it as stated", async () => {
    const s = new ExecutionService(deps(db, "COGNIS"));
    expect(await s.connect(U, { label: "x", key: KEY })).toMatchObject({ ok: false, error: { path: "signup" } });
    expect(await s.stateSignup(U)).toMatchObject({ ok: true, value: { url: "https://garuda.markets/?ref=COGNIS", stated_at: T0 } });
    expect((await s.connect(U, { label: "x", key: KEY })).ok).toBe(true);
    expect(await new ExecutionService(deps()).signup(U)).toMatchObject({ required: false, url: null });
  });

  // MN-VN-1, MN-VN-2
  it("read a connected account for its owner only, with its floors and never its key", async () => {
    const s = new ExecutionService(deps());
    const id = await connect(s);
    garuda.foreign = [{ symbol: "BTC", side: "short", size: 2_000_000n, entry: 6_000_000_000_000n, mark: 5_900_000_000_000n }];
    const r = await s.account(U, id);
    expect(r).toMatchObject({ ok: true, value: { id, label: "mine", mode: "live", key_hint: "...1234", program: "Squire", status: "active", read_at: T0, equity: "5000.00", floors: { program_drawdown: "4700.00", drawdown: "4775.00", target: "5500.00" }, positions: [{ symbol: "BTC", side: "short", size: "2.00", entry: "60000.00", mark: "59000.00" }] } });
    expect(await s.accounts("usr_bbbbbbbbbb")).toEqual([]);
    expect(await s.account("usr_bbbbbbbbbb", id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(JSON.stringify([r, await s.accounts(U)])).not.toMatch(/supersecret|sealed|v1\./);
  });

  it("say why an account cannot be read, with no numbers, and ask the venue once in 15 seconds", async () => {
    const s = new ExecutionService(deps());
    const id = await connect(s);
    garuda.down = true;
    const failed = await s.accounts(U);
    expect(failed).toMatchObject([{ id, error: "Garuda: maintenance" }]);
    expect(JSON.stringify(failed)).not.toMatch(/equity|balance/);
    garuda.down = false;
    expect(await s.account(U, id)).toMatchObject({ ok: true, value: { read_at: T0 } });
    garuda.down = true;
    clock.advance(READ_MS - 1);
    expect(await s.account(U, id)).toMatchObject({ ok: true, value: { read_at: T0 } });
    clock.advance(1);
    expect(await s.account(U, id)).toMatchObject({ ok: false });
  });

  // MN-VN-3, over both kinds of link.
  // MN-VN-4, over every combination of the two switches.
  it("MN-VN-4: says a venue is paper only exactly when no real trade can be placed there", () => {
    for (const keys of [true, false])
      for (const pumpLive of [true, false, undefined]) {
        const venues = new ExecutionService({ ...deps(), vault: keys ? deps().vault : null, ...(pumpLive === undefined ? {} : { pumpLive }) }).venues();
        const paper = (id: string) => venues.find((v) => v.id === id)?.paper_only;
        expect([paper("garuda"), paper("pumpfun"), paper("ftmo")]).toEqual([!keys, pumpLive !== true, true]);
      }
  });

  it("say what Cognis earns beside its own link, and nothing beside a plain one", () => {
    for (const code of ["COGNIS", null]) {
      const venues = new ExecutionService(deps(db, code)).venues();
      expect(venues.filter((v) => v.status === "live").map((v) => v.id)).toEqual(["garuda", "pumpfun", "phoenix"]);
      for (const v of venues) {
        if (v.id === "garuda") expect(v.signup).toEqual(code === null ? { url: "https://garuda.markets", affiliate: false, disclosure: null } : { url: "https://garuda.markets/?ref=COGNIS", affiliate: true, disclosure: AFFILIATE_NOTE });
        else if (v.id === "epicentral") expect(v.signup).toEqual({ url: "https://epicentral.markets", affiliate: false, disclosure: null });
        else expect(v.signup).toBeNull();
      }
    }
  });

  it("refuse a read-only key and a funded account", async () => {
    const s = new ExecutionService(deps());
    garuda.scopes = ["read"];
    expect(await s.connect(U, { label: "x", key: KEY })).toMatchObject({ ok: false, error: { path: "key" } });
    garuda.scopes = ["read", "trade"];
    garuda.stage = "funded";
    expect(await s.connect(U, { label: "x", key: KEY })).toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it("send the stop and the target with the order, and close with reduce-only", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = await live(s);
    await step(x, id);
    garuda.price = 104n * 100_000_000n;
    await step(x, id);
    expect(garuda.received.map((r) => [r.order.side, r.order.reduceOnly, r.order.stop, r.order.take])).toEqual([["buy", false, 9_850_000_000n, 10_300_000_000n], ["sell", true, null, null]]);
    const v = await look(s, id);
    expect(v.position).toBeNull();
    expect(Number(v.orders.find((o) => o.kind === "close")?.pnl)).toBeGreaterThan(0);
  });

  // MN-EX-9
  it("halt and touch nothing when a position it did not open appears", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = await live(s);
    garuda.foreign = [{ symbol: "BTC", side: "long", size: 1n, entry: 1n, mark: 1n }];
    await step(x, id);
    expect([(await look(s, id)).status, garuda.received.length]).toEqual(["stopped", 0]);
  });

  it("stop after three refusals in a row", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = await live(s);
    garuda.replies = ["reject", "reject", "reject", "reject"];
    for (let i = 0; i < 6; i += 1) await step(x, id, HOUR);
    expect([garuda.received.length, (await look(s, id)).status]).toEqual([3, "stopped"]);
    expect(told.at(-1)?.severity).toBe("urgent");
  });

  it("wait out an outage, tell the person once, and carry on", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = await live(s);
    garuda.down = true;
    for (let i = 0; i < 8; i += 1) await step(x, id, 300_000);
    expect(told.filter((t) => t.title.includes("cannot reach"))).toHaveLength(1);
    garuda.down = false;
    await step(x, id, 300_000);
    expect((await look(s, id)).position).not.toBeNull();
  });

  it("learn from the account whether an unanswered order filled, without sending it again", async () => {
    for (const [reply, holds] of [["fill_then_silent", true], ["lose", false]] as const) {
      db.close();
      db = sqliteDb();
      await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
      garuda = new FakeGaruda(clock);
      const d = deps();
      const s = new ExecutionService(d);
      const x = new Executor(d);
      const id = await live(s);
      garuda.replies = [reply];
      await step(x, id);
      expect((await look(s, id)).orders[0]?.status).toBe("sending");
      await step(x, id, SETTLE_MS);
      const v = await look(s, id);
      expect([garuda.received.length, v.orders[0]?.status, v.position !== null]).toEqual([1, holds ? "filled" : "lost", holds]);
    }
  });
});

describe("a stop or a failure in the middle of a step", () => {
  it("sends no opening order once a stop has landed, live or on paper", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const x = new Executor(d);
    const id = await live(s);
    garuda.midStep = () => s.stop(U, id);
    await step(x, id);
    expect(garuda.received).toEqual([]);
    await step(x, id, 0);
    expect([(await look(s, id)).status, (await look(s, id)).orders]).toEqual(["stopped", []]);

    const paper = Value(Started, await s.start(U, { playbook: await clear(s, { ...ALWAYS, name: "paper" }), mode: "paper" })).deployment;
    const data = { ...d.data, markets: async () => (await s.stop(U, paper), garuda.markets()) };
    clock.advance(60_000);
    await new Executor({ ...d, data }).tick(paper);
    expect(await look(s, paper)).toMatchObject({ position: null, orders: [] });
    await step(x, paper, 0);
    expect((await look(s, paper)).status).toBe("stopped");
  });

  it("sends nothing when another worker took the lease over", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const id = await live(s);
    garuda.midStep = () => db.prepare("UPDATE deployments SET lease_token = 'other'").run();
    await step(new Executor(d), id);
    expect(garuda.received).toEqual([]);
  });

  it("sends nothing when the lease could run out before the answer", async () => {
    const d = deps();
    const s = new ExecutionService(d);
    const id = await live(s);
    garuda.midStep = () => Promise.resolve(clock.advance(LEASE_MS - 5_000));
    await step(new Executor(d), id);
    expect(garuda.received).toEqual([]);
    expect((await look(s, id)).orders.map((o) => o.status)).toEqual(["lost"]);
  });

  it("does not trade the same bar again after an order that was lost", async () => {
    for (const reply of ["silent", "lose"] as const) {
      garuda.replies = [reply];
      const d = deps();
      const s = new ExecutionService(d);
      const x = new Executor(d);
      const id = await live(s, { ...ALWAYS, name: reply });
      const before = garuda.received.length;
      await step(x, id);
      for (let i = 0; i < 5; i += 1) await step(x, id, SETTLE_MS * 4);
      expect(garuda.received.length - before).toBe(1);
      const v = await look(s, id);
      expect([v.status, v.orders.map((o) => o.status)]).toEqual(["active", ["lost"]]);
      await s.stop(U, id);
      await step(x, id);
    }
  });
});

/** A database that dies at the nth statement run or batch, before or after it applies. */
const dying = (inner: TestDb, at: number, after: boolean): SqlDb & { died: () => boolean } => {
  let n = 0;
  let dead = false;
  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    if (dead) throw new Error("dead");
    n += 1;
    if (n !== at) return run();
    dead = true;
    if (after) await run();
    throw new Error("crash");
  };
  const wrapped = new WeakMap<SqlStatement, SqlStatement>();
  const wrap = (s: SqlStatement): SqlStatement => {
    const w: SqlStatement = { bind: (...v) => wrap(s.bind(...v)), first: () => guard(() => s.first()), all: () => guard(() => s.all()), run: () => guard(() => s.run()) };
    wrapped.set(w, s);
    return w;
  };
  return { prepare: (q) => wrap(inner.prepare(q)), batch: (list) => guard(() => inner.batch(list.map((s) => wrapped.get(s) ?? s))), died: () => dead };
};

/** What must hold however a run went. */
const invariants = async (s: ExecutionService, id: string) => {
  // MN-EX-3: every order the venue saw, it saw once, and Cognis has a row for it.
  const keys = garuda.received.map((r) => r.key);
  expect(new Set(keys).size).toBe(keys.length);
  const rows = z.array(z.object({ id: z.string(), status: z.string() })).parse((await db.prepare("SELECT id, status FROM execution_orders").all()).results);
  for (const k of keys) expect(rows.map((r) => r.id)).toContain(k);
  // Cognis and the venue agree on whether a trade is open, once nothing is in flight.
  if (rows.every((r) => r.status !== "sending")) expect((await look(s, id)).position !== null).toBe(garuda.book.position !== null);
};

describe("MN-EX-3: crashes and races", () => {
  it("a crash at any database call never sends an order twice, and the next worker recovers", async () => {
    let crashes = 0;
    for (const after of [false, true]) {
      for (let at = 1; at <= 14; at += 1) {
        db.close();
        db = sqliteDb();
        await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
        garuda = new FakeGaruda(clock);
        const s = new ExecutionService(deps());
        const id = await live(s);
        clock.advance(60_000);
        const bad = dying(db, at, after);
        await new Executor(deps(bad)).tick(id).catch(() => undefined);
        if (bad.died()) crashes += 1;
        const x = new Executor(deps());
        // Until the lease runs out nobody else may act on it.
        const sent = garuda.received.length;
        // (A crash before the claim applied leaves no lease, so there the next worker may act.)
        if (bad.died() && !(at === 1 && !after)) {
          await step(x, id, 0);
          expect(garuda.received.length).toBe(sent);
        }
        for (let i = 0; i < 4; i += 1) await step(x, id, LEASE_MS);
        await invariants(s, id);
        // An order written but never sent is given up, and its bar sat out; the next bar trades.
        expect(garuda.received.length).toBeLessThanOrEqual(1);
        await step(x, id, HOUR);
        await invariants(s, id);
        expect(garuda.received.length, `at ${String(at)} after ${String(after)}`).toBe(1);
        expect((await look(s, id)).position).not.toBeNull();
      }
    }
    expect(crashes).toBeGreaterThanOrEqual(10);
  });

  it("workers racing on one deployment, with a stop arriving at any point, send each order once", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.array(fc.constantFrom<Reply>("fill", "reject", "lose", "fill_then_silent"), { maxLength: 4 }), fc.option(fc.integer({ min: 0, max: 3 })), async (sch, replies, stopAt) => {
        db.close();
        db = sqliteDb();
        await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
        clock = fixedClock(T0);
        garuda = new FakeGaruda(clock);
        const s = new ExecutionService(deps());
        const id = await live(s);
        garuda.replies = [...replies];
        const inner = db;
        const statements = new WeakMap<SqlStatement, SqlStatement>();
        const wrap = (q: SqlStatement): SqlStatement => {
          const w: SqlStatement = { bind: (...v) => wrap(q.bind(...v)), first: () => sch.schedule(Promise.resolve(), "first").then(() => q.first()), all: () => sch.schedule(Promise.resolve(), "all").then(() => q.all()), run: () => sch.schedule(Promise.resolve(), "run").then(() => q.run()) };
          statements.set(w, q);
          return w;
        };
        const slow: SqlDb = { prepare: (q) => wrap(inner.prepare(q)), batch: (l) => sch.schedule(Promise.resolve(), "batch").then(() => inner.batch(l.map((q) => statements.get(q) ?? q))) };
        const opens = (): number => garuda.received.filter((r) => !r.order.reduceOnly).length;
        let atStop = 0;
        for (let round = 0; round < 4; round += 1) {
          clock.advance(LEASE_MS);
          if (round === 1) garuda.price = 98n * 100_000_000n;
          const work = Promise.all([new Executor(deps(slow)).tick(id), new Executor(deps(slow)).tick(id), ...(stopAt === round ? [new ExecutionService(deps(slow)).stop(U, id)] : [])]);
          await sch.waitFor(work);
          if (round === stopAt) atStop = opens();
          // Nothing opens once a stop has been taken.
          if (stopAt !== null && round > stopAt) expect(opens()).toBe(atStop);
          await invariants(s, id);
        }
        // Everything settles, and a stopped deployment leaves no trade open.
        garuda.replies = [];
        for (let i = 0; i < 6; i += 1) await step(new Executor(deps()), id, 300_000);
        await invariants(s, id);
        if (stopAt !== null) expect([(await look(s, id)).status, garuda.book.position]).toEqual(["stopped", null]);
      }),
      { numRuns: 60 },
    );
  });
});

describe("the price a run trades at", () => {
  // MN-EX-10. Found on 2026-12-31: Garuda left the forming 4h bar out, and a paper run filled at a price 92 minutes old.
  const four = { ...ALWAYS, timeframe: "4h" };
  const BAR = 14_400_000;
  const flat = (time: number, price: bigint) => ({ time, open: price, high: price, low: price, close: price });
  const world = () => {
    const now = { five: 100n * 100_000_000n, forming: false, fails: false };
    const d = deps();
    const coarse = 100n * 100_000_000n;
    const live = (_s: string, t: string) => {
      const at = clock.now();
      if (t === "5m") return now.fails ? Promise.reject(new Error("slow")) : Promise.resolve([flat(Math.floor(at / 300_000) * 300_000, now.five)]);
      const open = Math.floor(at / BAR) * BAR;
      const bars = Array.from({ length: 60 }, (_, i) => flat(open - (60 - i) * BAR, coarse));
      return Promise.resolve(now.forming ? [...bars, flat(open, now.five)] : bars);
    };
    const over = { ...d, data: { ...d.data, live } };
    return { now, s: new ExecutionService(over), x: new Executor(over) };
  };
  it("fills and stops at the newest price, whether or not the forming bar is there", async () => {
    for (const forming of [false, true]) {
      const { now, s, x } = world();
      Object.assign(now, { five: 110n * 100_000_000n, forming });
      const id = Value(Started, await s.start(U, { playbook: await clear(s, { ...four, name: `Four ${String(forming)}` }), mode: "paper", program: "squire" })).deployment;
      await step(x, id);
      const seen = Value(z.object({ position: z.object({ entry: z.string() }) }), await s.deployment(U, id));
      expect(Number(seen.position.entry)).toBeCloseTo(110.055, 6);
      now.five = 90n * 100_000_000n;
      await step(x, id);
      const after = await look(s, id);
      expect(after.position).toBeNull();
      expect(after.orders.map((o) => o.kind).sort()).toEqual(["close", "open"]);
    }
  });
  it("waits rather than trade at an old price when the new one cannot be read", async () => {
    const { now, s, x } = world();
    now.fails = true;
    const id = Value(Started, await s.start(U, { playbook: await clear(s, four), mode: "paper", program: "squire" })).deployment;
    await step(x, id);
    expect((await look(s, id)).orders).toEqual([]);
    now.fails = false;
    await step(x, id);
    expect((await look(s, id)).position).toMatchObject({ side: "long" });
  });
});

describe("market data", () => {
  it("asks Garuda at most 30 times a minute for prices, however many markets are in use, and forgets failures", async () => {
    let asked = 0;
    const m = newMarketData({ rules: garuda.rules, markets: garuda.markets, key: garuda.key, account: garuda.account, order: garuda.order, candles: () => ((asked += 1), Promise.resolve([])) }, clock);
    for (let t = 0; t < 120; t += 1) {
      clock.advance(1_000);
      await Promise.all(Array.from({ length: 20 }, (_, i) => m.live(`M${String(i)}`, "1h")));
      if (t === 59) asked = 0;
    }
    expect(asked).toBeLessThanOrEqual(30);
    garuda.down = true;
    await expect(m.rules()).rejects.toThrow();
    garuda.down = false;
    expect(await m.rules()).toHaveLength(3);
  });
});

const FILE = `name = "Two markets"
universe = ["SOL", "ETH"]
timeframe = "1h"
cooldown = 0
lean = param(1, 0, 2, step=1, label="Lean")
floor = param(0, -5, 5)


def on_bar():
    if position.profit < -0.5:
        go_flat()
        return
    if symbol == "ETH":
        go_short(stop=2, target=4, score=lean * 2)
    elif close > floor:
        go_long(stop=1.5, score=1)
`;
const At = z.object({ symbol: z.string(), universe: z.array(z.string()), position: z.object({ symbol: z.string(), side: z.string(), entry: z.string(), stop: z.string() }).nullable(), last: z.object({ why: z.string(), price: z.string() }).nullable(), status: z.string(), orders: z.array(z.object({ kind: z.string(), side: z.string(), status: z.string(), pnl: z.string().nullable() })) });

describe("a strategy file on a universe", () => {
  const E8 = 100_000_000n;
  beforeEach(() => void garuda.others.set("ETH", 2_000n * E8));

  it("trades the best market on paper, at that market's price, and leaves by its own rule", async () => {
    const d = deps();
    const [s, x] = [new ExecutionService(d), new Executor(d)];
    const id = Value(Started, await s.start(U, { playbook: await clear(s, { source: FILE }), mode: "paper", program: "squire" })).deployment;
    const see = async () => Value(At, await s.deployment(U, id));
    await step(x, id);
    // Filled 5 bps under the price asked for, with the stop 2% above the fill.
    expect(await see()).toMatchObject({ symbol: "ETH", universe: ["SOL", "ETH"], position: { symbol: "ETH", side: "short", entry: "1999.00", stop: "2038.98" }, last: { price: "1999.00" } });
    expect(told.at(-1)?.title).toBe("Two markets: opened ETH short");
    // SOL can move as it likes; only the held market matters.
    garuda.price = 10n * E8;
    garuda.mute.add("SOL");
    await step(x, id, HOUR);
    expect((await see()).position?.symbol).toBe("ETH");
    garuda.others.set("ETH", 2_012n * E8);
    await step(x, id, HOUR);
    const v = await see();
    expect(v.position).toBeNull();
    expect(v.orders.map((o) => `${o.kind} ${o.side} ${o.status}`).sort((a, b) => a.localeCompare(b))).toEqual(["close short filled", "open short filled"]);
    expect(Number(v.orders.find((o) => o.kind === "close")?.pnl)).toBeLessThan(0);
  });

  it("trades on while one market does not answer, and says so when none does", async () => {
    const d = deps();
    const [s, x] = [new ExecutionService(d), new Executor(d)];
    const id = Value(Started, await s.start(U, { playbook: await clear(s, { source: FILE }), mode: "paper", program: "squire" })).deployment;
    garuda.mute.add("ETH").add("SOL");
    for (let i = 0; i < 6; i += 1) await step(x, id, 600_000);
    expect(told.at(-1)).toMatchObject({ severity: "urgent", title: "Two markets: cannot reach Garuda" });
    garuda.mute.delete("SOL");
    await step(x, id, 600_000);
    expect(Value(At, await s.deployment(U, id)).position).toMatchObject({ symbol: "SOL", side: "long" });
  });

  it("sends the venue one order for the right market and side, and closes it with the opposite", async () => {
    garuda.mode = "sandbox";
    const d = deps();
    const [s, x] = [new ExecutionService(d), new Executor(d)];
    const connection = await connect(s);
    const id = Value(Started, await s.start(U, { playbook: await clear(s, { source: FILE }), mode: "sandbox", connection })).deployment;
    // The answer is lost although the order filled: the account says what happened.
    garuda.replies = ["fill_then_silent"];
    await step(x, id);
    await step(x, id, SETTLE_MS + 1_000);
    expect(Value(At, await s.deployment(U, id)).position).toMatchObject({ symbol: "ETH", side: "short", stop: "2038.98" });
    garuda.others.set("ETH", 2_050n * E8);
    await step(x, id);
    expect(garuda.received.map((r) => [r.order.symbol, r.order.side, r.order.reduceOnly])).toEqual([["ETH", "sell", false], ["ETH", "buy", true]]);
    expect(Value(At, await s.deployment(U, id)).position).toBeNull();
  });

  it("is not started on a market Garuda does not have", async () => {
    const s = new ExecutionService(deps());
    garuda.others.clear();
    expect(await s.start(U, { playbook: await clear(s, { source: FILE }), mode: "paper" })).toMatchObject({ ok: false, error: { message: "no such market ETH at Garuda" } });
    expect(await s.backtest(U, { draft: { source: FILE }, program: "squire" })).toMatchObject({ ok: false, error: { message: "no such market ETH at Garuda" } });
  });
});

describe("a strategy's log", () => {
  const NAMED = `name = "Named"
timeframe = "1h"
universe = ["SOL"]
def on_bar():
    note("price", close)
    up = signal("up", close > 1)
    if position.open:
        return
    if up:
        go_long(stop=2, target=4)
`;
  const Log = z.object({ steps: z.array(z.object({ id: z.number(), kind: z.string(), name: z.string(), thread: z.string().nullable(), signals: z.array(z.string()), by: z.string() })), signals: z.array(z.object({ name: z.string(), seen: z.number(), trades: z.number(), wins: z.number(), pnl: z.number() })), more: z.number().nullable() });
  const begin = async (over: SqlDb = db) => {
    const s = new ExecutionService(deps());
    const id = Value(Started, await s.start(U, { playbook: await clear(s, { source: NAMED }), mode: "paper", program: "squire" })).deployment;
    return { s, id, x: new Executor(deps(over)), logs: new StrategyLogService(new StrategyLogRepository(db), clock) };
  };
  const all = async (logs: StrategyLogService, run: string, user = U) => Value(Log, await logs.read(user, { run, limit: 500 }));

  it("follows a trade from its signal to its close, on one thread", async () => {
    const { id, x, logs } = await begin();
    await step(x, id);
    garuda.price = 90n * 100_000_000n;
    await step(x, id);
    const { steps, signals } = await all(logs, id);
    const trade = steps.filter((s) => s.thread === steps.find((k) => k.kind === "fill")?.thread).reverse();
    expect(trade.map((s) => `${s.kind}: ${s.name}`)).toEqual(["signal: up", "note: price", "decision: open long", "fill: opened", "decision: close", "fill: closed"]);
    expect(trade.filter((s) => s.kind === "fill").map((s) => s.signals)).toEqual([["up"], ["up"]]);
    expect(steps.every((s) => s.by === "cognis")).toBe(true);
    expect(signals).toMatchObject([{ name: "up", seen: 1, trades: 1, wins: 0 }]);
    expect(signals[0]?.pnl).toBeLessThan(0);
  });

  it("MN-LG-3: a crash at any write keeps the fill and its steps together, or neither", async () => {
    let crashes = 0;
    for (const after of [false, true])
      for (let at = 1; at <= 6; at += 1) {
        db.close();
        db = sqliteDb();
        await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
        garuda = new FakeGaruda(clock);
        const { s, id, logs } = await begin();
        clock.advance(60_000);
        const bad = dying(db, at, after);
        await new Executor(deps(bad)).tick(id).catch(() => undefined);
        if (bad.died()) crashes += 1;
        const together = async (): Promise<number> => {
          const fills = (await all(logs, id)).steps.filter((k) => k.kind === "fill").length;
          expect(fills, `at ${String(at)} after ${String(after)}`).toBe((await look(s, id)).orders.length);
          return fills;
        };
        await together();
        await step(new Executor(deps()), id, LEASE_MS + 1);
        expect(await together()).toBe(1);
      }
    expect(crashes).toBeGreaterThanOrEqual(4);
  });

  it("MN-LG-2 and 5: an agent's step is its own, only on the user's running strategy, and at most 60 an hour", async () => {
    const { s, id, x, logs } = await begin();
    await step(x, id);
    const mine = { run: id, step: { kind: "decision" as const, name: "kept it", text: "The news is old.", signals: ["up"], values: { on: 1 } } };
    expect(await logs.write("usr_bbbbbbbbbb", "claude", mine)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await logs.read("usr_bbbbbbbbbb", { run: id, limit: 10 })).toMatchObject({ ok: false, error: { code: "not_found" } });
    const was = (await all(logs, id)).signals;
    expect(await logs.write(U, "cognis", mine)).toMatchObject({ ok: true });
    // Nor can it make a signal look seen or a trade look won.
    expect(await logs.write(U, "cognis", { run: id, step: { ...mine.step, kind: "signal", name: "up" } })).toMatchObject({ ok: true });
    const got = await all(logs, id);
    expect(got.steps[1]).toMatchObject({ kind: "decision", name: "kept it", by: "agent: cognis" });
    expect(got.signals).toEqual(was);
    for (let i = 0; i < 58; i += 1) await logs.write(U, "claude", mine);
    expect(await logs.write(U, "claude", mine)).toMatchObject({ ok: false, error: { code: "limit_reached" } });
    clock.advance(HOUR + 1);
    expect(await logs.write(U, "claude", mine)).toMatchObject({ ok: true });
    Value(z.unknown(), await s.stop(U, id));
    await step(x, id);
    expect(await logs.write(U, "claude", mine)).toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it("MN-LG-4: keeps the newest 2,000 steps, and pages back through them", async () => {
    const { id, x, logs } = await begin();
    await db.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2100) INSERT INTO strategy_log (run_id, at, kind, name, text, signals, vals, written_by) SELECT ?, i, 'note', 'old ' || i, '', '[]', '{}', 'cognis' FROM n").bind(id).run();
    await step(x, id);
    const n = z.object({ n: z.number() }).parse(await db.prepare("SELECT COUNT(*) AS n FROM strategy_log WHERE run_id = ?").bind(id).first()).n;
    expect(n).toBe(2_000);
    expect(await logs.write(U, "claude", { run: id, step: { kind: "note", name: "one more", text: "", signals: [], values: {} } })).toMatchObject({ ok: true });
    expect(z.object({ n: z.number() }).parse(await db.prepare("SELECT COUNT(*) AS n FROM strategy_log WHERE run_id = ?").bind(id).first()).n).toBe(2_000);
    const first = Value(Log, await logs.read(U, { run: id, limit: 2 }));
    const next = Value(Log, await logs.read(U, { run: id, limit: 2, before: first.more ?? 0 }));
    expect(first.steps.map((s) => s.kind)).toEqual(["note", "fill"]);
    expect(next.steps[0]?.id).toBeLessThan(first.steps[1]?.id ?? 0);
  });
});

describe("a strategy file through the service", () => {
  const Version = z.object({ name: z.string(), universe: z.array(z.string()), timeframe: z.string(), source: z.string(), params: z.record(z.string(), z.unknown()), older: z.boolean(), file: z.object({ params: z.array(z.object({ name: z.string(), value: z.unknown(), default: z.unknown() })) }).nullable() });
  const Tested = z.object({ playbook: z.string().nullable(), universe: z.array(z.string()), markets: z.array(z.object({ symbol: z.string(), trades: z.number(), pnl: z.string() })), result: z.object({ trades: z.number(), net_pnl: z.string() }) });
  const Swept = z.object({ axes: z.array(z.object({ name: z.string() })), map: z.object({ xs: z.array(z.number()), ys: z.array(z.number()), parts: z.number() }).optional(), tests: z.array(z.object({ x: z.number(), y: z.number().nullable(), own: z.boolean(), symbol: z.string() })) });
  beforeEach(() => {
    garuda.others.set("ETH", 2_000n * 100_000_000n);
    garuda.rising = true;
  });

  it("is saved with its values, shown as it was written, and never changed by a later version", async () => {
    const s = new ExecutionService(deps());
    const p = await save(s, { source: FILE, params: { lean: 2 }, universe: ["ETH"] });
    const again = Value(Made, await s.create(U, { source: FILE }, "test", p.id)).playbook;
    expect(again).toBe(`${p.id}@2`);
    const v = Value(Version, await s.get(U, p));
    expect(v).toMatchObject({ name: "Two markets", universe: ["ETH"], timeframe: "1h", source: FILE, params: { lean: 2 }, older: false });
    expect(v.file?.params[0]).toMatchObject({ name: "lean", value: 2, default: 1 });
    const old = Value(Version, await s.get(U, await save(s)));
    expect(old).toMatchObject({ older: true, universe: ["SOL"] });
    expect(s.validate({ source: old.source })).toMatchObject({ valid: true, name: old.name });
  });

  it("MN-SF-10: is looked at up to where the sealed part begins, and only in its own markets", async () => {
    const s = new ExecutionService(deps());
    const Look = z.object({ candles: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])), plots: z.array(z.object({ values: z.array(z.number().nullable()) })), signals: z.array(z.object({ name: z.string(), times: z.array(z.number()) })), asks: z.array(z.object({ time: z.number(), because: z.array(z.string()) })), sealed_from: z.number() });
    const source = 'name = "L"\nuniverse = ["SOL", "ETH"]\ntimeframe = "1h"\nplot(sma(close, 5))\ndef on_bar():\n    if signal("up", close > close[1]):\n        go_long(stop=1)\n';
    const look = Value(Look, await s.inspect(U, { draft: { source }, symbol: "ETH", bars: 50 }));
    const p = await save(s, { source });
    const proof = Value(z.object({ sealed_from: z.number() }).or(z.object({ result: z.object({ sealed_from: z.number() }) })), await s.prove(U, { playbook: p, program: "squire" }));
    expect(look.sealed_from).toBe("result" in proof ? proof.result.sealed_from : proof.sealed_from);
    expect(look.candles).toHaveLength(50);
    expect(look.plots[0]?.values).toHaveLength(50);
    expect(Math.max(...look.candles.map((c) => c[0]), ...look.asks.map((a) => a.time))).toBeLessThan(look.sealed_from);
    expect(look.asks.length).toBeGreaterThan(0);
    for (const a of look.asks) expect(a.because).toEqual(["up"]);
    expect(await s.inspect(U, { draft: { source }, symbol: "BTC", bars: 50 })).toMatchObject({ ok: false, error: { path: "symbol" } });
  });

  it("MN-SF-4: takes values and markets for one test, inside their bounds, without changing what is saved", async () => {
    const s = new ExecutionService(deps());
    const p = await save(s, { source: FILE });
    const own = Value(Tested, await s.backtest(U, { playbook: p, program: "squire" }));
    expect(own).toMatchObject({ playbook: `${p.id}@1`, universe: ["SOL", "ETH"] });
    expect(own.markets.map((m) => m.symbol)).toEqual(["SOL", "ETH"]);
    // Shorting a market that only rises loses; ETH is the one it leans to.
    expect(own.markets[0]?.trades).toBe(0);
    expect(own.result.net_pnl.startsWith("-")).toBe(true);
    const other = Value(Tested, await s.backtest(U, { playbook: p, params: { lean: 0 }, program: "squire" }));
    expect(other.playbook).toBeNull();
    expect(other.markets[1]?.trades).toBe(0);
    expect(other.result.net_pnl.startsWith("-")).toBe(false);
    const one = Value(Tested, await s.backtest(U, { playbook: p, universe: ["SOL"], program: "squire" }));
    expect(one.universe).toEqual(["SOL"]);
    expect(Value(Version, await s.get(U, p))).toMatchObject({ params: {}, universe: ["SOL", "ETH"] });
    expect(await s.backtest(U, { playbook: p, params: { lean: 3 }, program: "squire" })).toMatchObject({ ok: false, error: { message: "`lean` is 3: it must be from 0 to 2", fix: "line 5, column 8 of the file" } });
    expect(await s.backtest(U, { draft: ALWAYS, params: { lean: 1 }, program: "squire" })).toMatchObject({ ok: false, error: { path: "params" } });
    expect(await s.backtest(U, { draft: { source: "name = 1 +" }, program: "squire" })).toMatchObject({ ok: false, error: { path: "draft.source" } });
  });

  it("is swept over its variables, all together or a market at a time", async () => {
    const s = new ExecutionService(deps());
    const draft = { source: FILE };
    const near = Value(Swept, await s.sweep(U, { draft, program: "squire" }));
    expect(near.axes.map((a) => a.name)).toEqual(["lean", "floor"]);
    expect(near.tests.filter((t) => t.own)).toMatchObject([{ x: 1, y: 0, symbol: "SOL, ETH" }]);
    const part = Value(Swept, await s.sweep(U, { draft, program: "squire", over: ["floor"], map_part: 3 }));
    expect(part.map).toMatchObject({ ys: [], parts: 4 });
    expect(part.map?.xs).toHaveLength(11);
    expect(part.tests).toHaveLength(2);
    const whole = Value(Swept, await s.sweep(U, { draft, program: "squire", over: ["lean", "floor"], map_part: 0 }));
    expect(whole.map?.parts).toBe(3);
    expect(whole.tests).toHaveLength(11);
    const each = Value(Swept, await s.sweep(U, { draft, program: "squire", over: ["lean"], symbols: ["SOL", "ETH"] }));
    expect(new Set(each.tests.map((t) => t.symbol))).toEqual(new Set(["SOL", "ETH"]));
    expect(await s.sweep(U, { draft, program: "squire", over: ["lean"], map_part: 3 })).toMatchObject({ ok: false, error: { path: "map_part" } });
    expect(await s.sweep(U, { draft, program: "squire", over: ["nope"] })).toMatchObject({ ok: false, error: { path: "over" } });
    expect(await s.sweep(U, { draft: ALWAYS, program: "squire", over: ["x"] })).toMatchObject({ ok: false, error: { path: "over" } });
    expect(await s.sweep(U, { draft: { source: FILE.replace(/^(lean|floor) = .*$/gm, "$1 = 1") }, program: "squire" })).toMatchObject({ ok: false, error: { message: "the file has no variables with a range to sweep" } });
    const rules = Value(Swept, await s.sweep(U, { draft: ALWAYS, program: "squire", map_part: 0 }));
    expect(rules.axes.map((a) => a.name)).toEqual(["stop_loss_pct", "take_profit_pct"]);
    expect(rules.map).toMatchObject({ parts: 4 });
  });

  it("asks Garuda for as many bars as the file reads", async () => {
    const asked: number[] = [];
    garuda.candles = (_s, _t, from, to) => {
      asked.push((to - from) / HOUR);
      return Promise.resolve([]);
    };
    const data = newMarketData(garuda, clock);
    await data.live("SOL", "1h");
    await data.live("SOL", "1h", 202);
    await data.live("SOL", "1h", 203);
    await data.live("SOL", "1h", 601);
    expect(asked).toEqual([400, 1_202]);
  });
});

describe("limit orders and the order book on paper", () => {
  const fileOf = (args: string) => ({ source: `name = "L"\nuniverse = ["SOL"]\ntimeframe = "1h"\n\ndef on_bar():\n    go_long(stop=1, target=2, ${args})\n` });
  const RESTING = fileOf("limit=0.5, wait=2");
  const HELD = z.object({ memory: z.object({ resting: z.object({ price: z.string() }).nullable() }) });
  const resting = async (id: string) => HELD.parse(JSON.parse(z.object({ state_json: z.string() }).parse(await db.prepare("SELECT state_json FROM deployments WHERE id = ?").bind(id).first()).state_json)).memory.resting;
  const begin = async (spec: unknown, over: Partial<ConstructorParameters<typeof Executor>[0]> = {}) => {
    const d = { ...deps(), ...over };
    const s = new ExecutionService(d);
    const id = Value(Started, await s.start(U, { playbook: await clear(s, spec), mode: "paper", program: "squire" })).deployment;
    return { s, id, x: new Executor(d) };
  };

  it("MN-LO-1: rests, ignores a touch, and fills at exactly its limit, whichever worker looks", async () => {
    const { s, id, x } = await begin(RESTING);
    await step(x, id);
    expect(await resting(id)).toEqual({ price: "9950000000" });
    expect((await look(s, id)).orders).toEqual([]);
    garuda.price = 9_950_000_000n;
    await step(new Executor(deps()), id, 15_000);
    expect((await look(s, id)).orders).toEqual([]);
    garuda.price = 9_940_000_000n;
    await step(new Executor(deps()), id, 15_000);
    const row = z.object({ price: z.string(), stop: z.string(), take: z.string() }).parse(await db.prepare("SELECT price, stop, take FROM execution_orders").first());
    expect(row).toEqual({ price: "9950000000", stop: "9850500000", take: "10149000000" });
    expect([(await look(s, id)).position?.side, await resting(id)]).toEqual(["long", null]);
    expect(garuda.received).toEqual([]);
  });

  it("looks every 15 seconds while an order rests, and stops with nothing left behind", async () => {
    const { s, id, x } = await begin(RESTING);
    await step(x, id);
    const next = async () => z.object({ lease_until: z.number() }).parse(await db.prepare("SELECT lease_until FROM deployments WHERE id = ?").bind(id).first()).lease_until - clock.now();
    expect(await next()).toBe(15_000);
    expect(await s.stop(U, id)).toMatchObject({ ok: true });
    garuda.price = 9_900_000_000n;
    await step(x, id, 0);
    expect(await look(s, id)).toMatchObject({ status: "stopped", position: null, orders: [] });
  });

  it("a crash at any database call leaves the order resting or filled once, never both", async () => {
    let crashes = 0;
    for (const after of [false, true])
      for (let at = 1; at <= 6; at += 1) {
        db.close();
        db = sqliteDb();
        await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
        garuda = new FakeGaruda(clock);
        const { s, id, x } = await begin(RESTING);
        await step(x, id);
        garuda.price = 9_940_000_000n;
        clock.advance(15_000);
        const bad = dying(db, at, after);
        await new Executor(deps(bad)).tick(id).catch(() => undefined);
        if (bad.died()) crashes += 1;
        const whole = async (): Promise<number> => {
          const v = await look(s, id);
          expect([v.orders.length, v.position !== null, (await resting(id)) === null], `at ${String(at)} after ${String(after)}`).toEqual(v.orders.length === 0 ? [0, false, false] : [1, true, true]);
          return v.orders.length;
        };
        await whole();
        await step(new Executor(deps()), id, LEASE_MS + 1);
        expect(await whole()).toBe(1);
      }
    expect(crashes).toBeGreaterThanOrEqual(4);
  });

  it("MN-LO-7: never starts on a connected account", async () => {
    const s = new ExecutionService(deps());
    garuda.mode = "sandbox";
    const connection = await connect(s);
    expect(await s.start(U, { playbook: await clear(s, RESTING), mode: "sandbox", connection })).toMatchObject({ ok: false, error: { code: "conflict", message: "a strategy with limit orders runs on paper only" } });
    expect(await s.start(U, { playbook: await clear(s), mode: "sandbox", connection })).toMatchObject({ ok: true });
  });

  it("MN-LO-5: opens nothing without a book, and asks for one only when a bar is judged", async () => {
    const good = { spreadBps: 1, bands: [{ bps: 10, bidUsd: 900_000, askUsd: 300_000 }] };
    const asks: string[] = [];
    const depth = (reply: () => Promise<typeof good>) => (symbol: string) => (asks.push(symbol), reply());
    for (const over of [{}, { depth: depth(() => Promise.reject(new Error("down"))) }, { depth: depth(() => Promise.resolve({ ...good, bands: [] })) }]) {
      const { s, id, x } = await begin({ source: fileOf("book=0.1").source.replace(/name = "[^"]*"/, `name = "${String(asks.length)}${String(Object.keys(over).length)}"`) }, over);
      await step(x, id);
      expect((await look(s, id)).orders).toEqual([]);
      await s.stop(U, id);
      await step(x, id, 0);
    }
    asks.length = 0;
    const { s, id, x } = await begin(fileOf("book=0.1"), { depth: depth(() => Promise.resolve(good)) });
    await step(x, id);
    await step(x, id, 15_000);
    expect((await look(s, id)).orders).toHaveLength(1);
    expect(asks).toEqual(["SOL"]);
    asks.length = 0;
    const plain = await begin(ALWAYS, { depth: depth(() => Promise.resolve(good)) });
    await step(plain.x, plain.id);
    expect(asks).toEqual([]);
  });

  it("MN-LO-6: says with a test that the book was not part of it", async () => {
    const s = new ExecutionService(deps());
    const Said = z.object({ not_tested: z.string().optional() });
    const of = async (spec: unknown) => Value(Said, await s.backtest(U, { draft: spec, program: "squire" })).not_tested;
    expect(await of(fileOf("book=0.1"))).toMatch(/not part of this test/);
    expect(await of(RESTING)).toBeUndefined();
    const p = await save(s, fileOf("book=0.1"));
    expect(Value(Said, await s.prove(U, { playbook: p, program: "squire" })).not_tested).toMatch(/not part of this test/);
  });
});

describe("live limits and other markets", () => {
  const begin = async (body: string, over: Partial<ExecutorDeps> = {}) => {
    const s = new ExecutionService(deps());
    const source = `name = "W${String(seed)}"\nuniverse = ["SOL"]\ntimeframe = "1h"\ncooldown = 0\n\ndef on_bar():\n    ${body}\n`;
    const id = Value(Started, await s.start(U, { playbook: await clear(s, { source }), mode: "paper", program: "squire" })).deployment;
    return { s, id, x: new Executor({ ...deps(), ...over }) };
  };
  const now = { spreadBps: 1, bands: [{ bps: 25, bidUsd: 900_000, askUsd: 300_000 }], fundingEightHourPct: 0.01, openInterestUsd: 5_000_000 };

  it("MN-WL-2: opens when every limit holds, and nothing when one does not or cannot be read", async () => {
    const wants = "go_long(stop=1, target=50, max_spread=2, min_depth=300000, max_funding=0.01, min_interest=5000000)";
    const cases: [Partial<ExecutorDeps>, number, RegExp][] = [
      [{ depth: () => Promise.resolve(now) }, 1, /inside every limit/],
      [{ depth: () => Promise.resolve({ ...now, fundingEightHourPct: 0.02 }) }, 0, /would pay 0.0200% funding/],
      [{ depth: () => Promise.reject(new Error("down")) }, 0, /could not be read/],
      [{}, 0, /could not be read/],
    ];
    for (const [over, orders, said] of cases) {
      const { s, id, x } = await begin(wants, over);
      await step(x, id);
      expect((await look(s, id)).orders).toHaveLength(orders);
      const log = z.array(z.object({ text: z.string() })).parse((await db.prepare("SELECT text FROM strategy_log WHERE run_id = ? AND name = 'live limits'").bind(id).all()).results);
      expect(log.map((l) => l.text).join()).toMatch(said);
      await s.stop(U, id);
      await step(x, id, 0);
    }
  });
  it("MN-WL-3: waits while the other market cannot be read, then trades on its closed bar", async () => {
    garuda.others.set("BTC", 50_000n * 100_000_000n);
    garuda.mute.add("BTC");
    const { s, id, x } = await begin('if market("BTC", close) > 49000 and market("BTC", close) < 51000:\n        go_long(stop=1, target=50)');
    await step(x, id);
    expect((await look(s, id)).orders).toEqual([]);
    garuda.mute.clear();
    await step(x, id);
    expect((await look(s, id)).orders).toHaveLength(1);
    // Its stop is still minded when the other market goes quiet again.
    garuda.mute.add("BTC");
    garuda.price = (garuda.price * 95n) / 100n;
    await step(x, id);
    expect((await look(s, id)).orders).toHaveLength(2);
  });
});
