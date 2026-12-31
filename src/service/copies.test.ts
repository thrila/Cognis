import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runs } from "../../test/runs.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import type { Place, WalletTrade } from "../model/wallet.js";
import { seededRandom } from "../core/random.js";
import type { SqlDb } from "../dao/db.js";
import type { Candle } from "../model/venue.js";
import { fixedClock } from "../platform/clock.js";
import { VenueError } from "../platform/garuda.js";
import { CopyRepository } from "../repository/copies.js";
import { StrategyLogRepository } from "../repository/strategy-log.js";
import { CopyService, StartCopyInput, type CopyDeps } from "./copies.js";
import { StrategyLogService } from "./strategy-log.js";
import { StreamQuery, StreamService } from "./stream.js";

const T0 = Date.UTC(2026, 11, 31, 10);
const [U, V] = ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb"];
const THEM = "9".repeat(40);
const P = 100_000_000n;
let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let seed = 1n;
let price: bigint;
let theirs: WalletTrade[];
let down: Error | null;
let told: string[];
let slot = 1;

const phoenix = {
  walletTrades: (_w: string, seen: Place | null) => {
    if (down !== null) return Promise.reject(down);
    return Promise.resolve({ trades: seen === null ? theirs.slice(-1) : theirs.filter((t) => t.place[0] > seen[0]), missed: false });
  },
};
const candle = (): Candle => ({ time: clock.now() - (clock.now() % 300_000), open: price, high: price, low: price, close: price });
const data = { markets: () => Promise.resolve([{ symbol: "SOL", maxLeverage: 20, tradable: true, class: "crypto" }]), live: () => Promise.resolve([candle()]) };
const no = () => Promise.reject(new Error("not used"));
const make = (over: Partial<CopyDeps> = {}, on: SqlDb = db): CopyService =>
  new CopyService({ repo: new CopyRepository(on), phoenix, data, hunts: { launchCopy: no, copies: () => Promise.resolve([]), get: no, stop: no }, clock, random: () => seededRandom((seed += 1n)), notify: { system: (_u, n) => (told.push(n.title), Promise.resolve("ntf_aaaaaaaaaa")) }, wake: () => undefined, ...over });
const them = (before: number, after: number, over: Partial<WalletTrade> = {}): void => void theirs.push({ place: [(slot += 1), 0, 0, 0], at: clock.now(), symbol: "SOL", book: "0/0", before: BigInt(before), after: BigInt(after), price, ...over });
const View = z.object({ copy: z.string(), status: z.string(), why: z.string(), equity: z.string(), copied: z.number(), not_copied: z.number(), closed: z.number(), open: z.object({ side: z.string() }).nullable(), trades: z.array(z.object({ why: z.string(), pnl: z.string() })) });
const see = async (id: string, s = make()) => {
  const r = await s.get(U, id);
  if (!r.ok) throw new Error(r.error.message);
  return View.parse(r.value);
};
const begin = async (over: object = {}, s = make()): Promise<string> => {
  const r = await s.start(U, StartCopyInput.parse({ venue: "phoenix", wallet: THEM, ...over }));
  if (!r.ok) throw new Error(r.error.message);
  return z.object({ copy: z.string() }).parse(r.value).copy;
};
const step = async (wait = 10_000, s = make()): Promise<void> => {
  clock.advance(wait);
  await s.tickDue();
};
const seedDb = async (on: TestDb): Promise<void> => {
  for (const u of [U, V]) await on.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
};
const names = async (id: string, on: SqlDb = db): Promise<string[]> => z.array(z.object({ name: z.string() })).parse((await on.prepare("SELECT name FROM strategy_log WHERE run_id = ? ORDER BY id").bind(id).all()).results).map((r) => r.name);

beforeEach(async () => {
  db = sqliteDb();
  await seedDb(db);
  clock = fixedClock(T0);
  price = 100n * P;
  theirs = [];
  down = null;
  told = [];
  them(0, 1);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe("copying a Phoenix wallet", () => {
  it("follows it in and out, and keeps the books and the log", async () => {
    const id = await begin();
    await step();
    expect(await see(id)).toMatchObject({ open: null, copied: 0 });
    them(0, -5);
    await step();
    expect(await see(id)).toMatchObject({ open: { side: "short" }, copied: 1, closed: 0 });
    price = 99n * P;
    them(-5, 0);
    await step();
    const v = await see(id);
    expect(v).toMatchObject({ open: null, copied: 1, closed: 1, trades: [{ why: "The wallet closed its trade." }] });
    expect(Number(v.trades[0]?.pnl)).toBeGreaterThan(0);
    expect(await names(id)).toEqual(["copy short", "opened", "closed"]);
    expect(told.map((t) => t.split(": ")[1])).toEqual(["opened", "closed"]);
  });
  it("says at once when the wallet cannot be read or has nothing there", async () => {
    const start = () => make().start(U, StartCopyInput.parse({ venue: "phoenix", wallet: THEM }));
    down = new VenueError(502, "Phoenix's record of that wallet was not in the expected shape");
    expect(await start()).toMatchObject({ ok: false, error: { code: "internal", message: down.message } });
    down = null;
    theirs = [];
    expect(await start()).toMatchObject({ ok: false, error: { code: "conflict", path: "wallet" } });
    them(0, 1);
    for (let i = 0; i < 3; i += 1) expect((await start()).ok).toBe(true);
    expect(await start()).toMatchObject({ ok: false, error: { code: "limit_reached" } });
  });
  it("MN-WL-5: a slow answer counts towards the delay, and an old price is no price", async () => {
    const id = await begin();
    await step();
    them(0, 5);
    const slow = { ...data, live: () => (clock.advance(55_000), Promise.resolve([candle()])) };
    await step(10_000, make({ data: slow }));
    expect(await see(id)).toMatchObject({ copied: 0, not_copied: 1 });
    them(5, 0);
    them(0, 5);
    const old = { ...data, live: () => Promise.resolve([{ ...candle(), time: clock.now() - 600_001 }]) };
    await step(10_000, make({ data: old }));
    expect(await see(id)).toMatchObject({ copied: 0, not_copied: 2 });
  });
  it("MN-WL-5: guardrails given can only be tighter", async () => {
    const id = await begin({ guardrails: { risk_per_trade_bps: 200, max_trades_per_day: 1 } });
    const g = z.object({ guardrails: z.object({ risk_per_trade_bps: z.number(), max_trades_per_day: z.number() }) });
    const r = await make().get(U, id);
    expect(r.ok && g.parse(r.value).guardrails).toEqual({ risk_per_trade_bps: 50, max_trades_per_day: 1 });
  });
  it("shows the limits it was given and the money as it stands", async () => {
    const id = await begin({ name: "Mine", markets: ["SOL", "SOL"], max_delay_s: 45, max_gap_pct: 0.4, stop_pct: 1.5, take_pct: 3, max_hold_h: 6 });
    await step();
    const limits = { name: "Mine", label: "Simulated", venue: "phoenix", wallet: THEM, markets: ["SOL"], max_delay_s: 45, max_gap_pct: 0.4, stop_pct: 1.5, take_pct: 3, max_hold_h: 6, starting: "5000.00" };
    const flat = await make().get(U, id);
    expect(flat).toMatchObject({ ok: true, value: { ...limits, equity: "5000.00", pnl: "0.00", open: null, closed: 0 } });
    them(0, 5);
    await step();
    expect(await make().get(U, id)).toMatchObject({ ok: true, value: { ...limits, open: { symbol: "SOL", side: "long", entry: "100.05" }, closed: 0 } });
    price = 101n * P;
    them(5, 0);
    await step();
    const v = await see(id);
    const r = z.object({ pnl: z.string(), wins: z.number() }).parse(await make().get(U, id).then((x) => (x.ok ? x.value : null)));
    expect(Number(r.pnl)).toBeCloseTo(Number(v.equity) - 5_000, 2);
    expect(Number(r.pnl)).toBeCloseTo(Number(v.trades[0]?.pnl), 2);
    expect([Number(r.pnl) > 0, r.wins]).toEqual([true, 1]);
    const bare = await begin({ take_pct: null, max_hold_h: null });
    expect(await make().get(U, bare)).toMatchObject({ ok: true, value: { markets: "any", take_pct: null, max_hold_h: null, name: "Copy of 9999…9999" } });
  });
  it("takes a price of nothing, or no price, as no price", async () => {
    for (const live of [() => Promise.resolve([{ ...candle(), close: 0n }]), () => Promise.resolve([]), () => Promise.reject(new Error("down"))]) {
      const id = await begin();
      await step();
      them(0, 5);
      await step(10_000, make({ data: { ...data, live } }));
      expect(await see(id)).toMatchObject({ copied: 0, not_copied: 1 });
      await make().stop(U, id);
      await step();
    }
  });
  it("hands a Pump.fun wallet, and what is asked of that copy later, to token runs with the same limits", async () => {
    const calls: unknown[] = [];
    const say = (what: string) => (user: string, x: unknown) => (calls.push([what, user, x]), Promise.resolve({ ok: true as const, value: { hunt: "hunt_aaaaaaaaaa", mode: "paper" as const } }));
    let woken = 0;
    const s = make({ hunts: { launchCopy: say("start"), copies: () => Promise.resolve([]), get: say("get"), stop: say("stop") }, wake: () => (woken += 1) });
    expect(await s.start(U, StartCopyInput.parse({ venue: "pumpfun", wallet: THEM, max_delay_s: 30, max_gap_pct: 7, stop_pct: 20, take_pct: 40, max_hold_h: 2 }))).toMatchObject({ ok: true, value: { copy: "hunt_aaaaaaaaaa", mode: "paper", label: "Simulated" } });
    expect(calls[0]).toMatchObject(["start", U, { name: "Copy of 9999…9999", follow: { wallet: THEM, max_delay_s: 30, max_gap_pct: 7 }, exit: { stop_loss_pct: 20, take_profit_pct: 40, trailing_pct: null, max_hold_min: 120 }, filters: { safe_rights: true } }]);
    await s.get(U, "hunt_aaaaaaaaaa");
    await s.stop(U, "hunt_aaaaaaaaaa");
    expect(calls.slice(1)).toEqual([["get", U, "hunt_aaaaaaaaaa"], ["stop", U, "hunt_aaaaaaaaaa"]]);
    const id = await begin({}, s);
    expect(woken).toBe(1);
    await s.stop(U, id);
    expect(woken).toBe(2);
  });
  it("stops when asked, closing what is open", async () => {
    const id = await begin();
    await step();
    them(0, 5);
    await step();
    expect(await make().stop(V, id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await make().stop(U, id)).toMatchObject({ ok: true, value: { status: "stopping" } });
    await step(0);
    expect(await see(id)).toMatchObject({ status: "stopped", open: null, closed: 1 });
    expect(await make().running()).toBe(false);
  });
  it("MN-WL-4: has nowhere to keep an account or send an order", async () => {
    const columns = z.array(z.object({ name: z.string() })).parse((await db.prepare("SELECT name FROM pragma_table_info('copies')").all()).results).map((c) => c.name);
    expect(columns.filter((c) => /mode|conn|account|wallet|key|order/.test(c))).toEqual([]);
    for (const more of [{ mode: "live" }, { connection: "conn_aaaaaaaaaa" }]) expect(StartCopyInput.safeParse({ venue: "phoenix", wallet: THEM, ...more }).success).toBe(false);
    const id = await begin();
    await step();
    them(0, 5);
    await step();
    expect((await see(id)).copied).toBe(1);
    expect((await db.prepare("SELECT 1 FROM execution_orders").all()).results).toEqual([]);
  });
  it("is in the log and the stream of its owner alone", async () => {
    const id = await begin();
    await step();
    them(0, 5);
    await step();
    const logs = new StrategyLogService(new StrategyLogRepository(db), clock);
    const q = { run: id, limit: 50 };
    expect(await logs.read(U, q)).toMatchObject({ ok: true, value: { steps: [{ name: "opened" }, { name: "copy long" }], signals: [{ name: "wallet", trades: 1 }] } });
    expect((await logs.read(V, q)).ok).toBe(false);
    const events = async (user: string) => {
      const out: unknown[] = [];
      for await (const e of new StreamService(new StrategyLogRepository(db)).events(user, StreamQuery.parse({ after: 0, max_s: 0 }), no)) out.push(e);
      return JSON.stringify(out);
    };
    expect(await events(U)).toMatch(new RegExp(`${id}.*"equity":"\\d+\\.\\d\\d"`));
    expect(await events(V)).not.toContain(id);
    expect((await make().get(V, id)).ok).toBe(false);
    expect(z.object({ copies: z.array(z.unknown()) }).parse(await make().list(V)).copies).toEqual([]);
  });

  it("a crash at any write keeps the state and its log together", async () => {
    let crashes = 0;
    for (let at = 0; at <= 3; at += 1) {
      db.close();
      db = sqliteDb();
      await seedDb(db);
      theirs = [];
      them(0, 1);
      const id = await begin();
      await step();
      them(0, 5);
      db.failNextBatchAfter(at);
      await step();
      const [v, log] = [await see(id), await names(id)];
      if (v.copied === 0) crashes += 1;
      expect(log).toEqual(v.copied === 0 ? [] : ["copy long", "opened"]);
      await step();
      expect(await see(id)).toMatchObject({ copied: 1 });
      expect(await names(id)).toEqual(["copy long", "opened"]);
    }
    expect(crashes).toBeGreaterThanOrEqual(3);
  });
  // Invariant: whatever order two workers' and a stop's awaits resolve in, each of the wallet's trades is
  // acted on once, the log holds exactly what the books hold, and a stop is never undone.
  it("two workers and a stop never act twice", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.boolean(), async (sched, stopping) => {
        const own = sqliteDb();
        await seedDb(own);
        theirs = [];
        them(0, 1);
        told = [];
        const id = await begin({}, make({}, own));
        await step(10_000, make({}, own));
        them(0, 5);
        clock.advance(10_000);
        const racing = make({ phoenix: { walletTrades: (w, s) => sched.schedule(phoenix.walletTrades(w, s)) }, data: { ...data, live: () => sched.schedule(data.live()) } }, own);
        const stop = async (): Promise<void> => {
          await sched.schedule(Promise.resolve());
          if (stopping) await racing.stop(U, id);
        };
        await sched.waitFor(Promise.all([racing.tickDue(), racing.tickDue(), stop()]));
        const v = await see(id, make({}, own));
        const log = await names(id, own);
        expect(log.filter((n) => n === "opened")).toHaveLength(v.copied);
        expect(v.copied).toBeLessThanOrEqual(1);
        expect(told.filter((t) => t.endsWith(": opened"))).toHaveLength(v.copied);
        expect(log.filter((n) => n === "closed")).toHaveLength(v.closed);
        if (stopping) {
          await step(20_000, make({}, own));
          expect(await see(id, make({}, own))).toMatchObject({ status: "stopped", open: null });
        } else expect(v.copied).toBe(1);
        own.close();
      }),
      { numRuns: runs(40) },
    );
  }, 60_000);
});
