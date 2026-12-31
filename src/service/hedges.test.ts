import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeGaruda, HOUR } from "../../test/fake-garuda.js";
import { runs } from "../../test/runs.js";
import { pass } from "../../test/stages.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { EXAMPLE_PLAYBOOK } from "../core/playbook.js";
import { seededRandom } from "../core/random.js";
import type { SqlDb } from "../dao/db.js";
import type { Candle } from "../model/venue.js";
import { fixedClock } from "../platform/clock.js";
import { ExecutionRepository } from "../repository/execution.js";
import { HedgeRepository } from "../repository/hedges.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { ExecutionService, newAccountReads } from "./execution.js";
import { Executor } from "./executor.js";
import { ExposureInput, HedgeRef, HedgeService, OpenHedgeInput } from "./hedges.js";
import { MarketStore } from "./market-store.js";

const T0 = 20_000 * 86_400_000 + HOUR;
const [U, V] = ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb"];
const P = 100_000_000n;
const book = (symbol: string, side: "long" | "short") => ({ ...EXAMPLE_PLAYBOOK, name: `${symbol} ${side}`, symbol, side, entry: { any: [{ metric: "price", op: ">", value: 0 }] } });

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let garuda: FakeGaruda;
let told: { severity: string; title: string; body: string }[];
let rate: number | null;
let seed: bigint;
/** What each market is made of: BTC's own moves times this. */
let betas: Map<string, number>;

const setup = async (): Promise<void> => {
  db = sqliteDb();
  clock = fixedClock(T0);
  garuda = new FakeGaruda(clock);
  garuda.others.set("BTC", 1_000n * P);
  garuda.others.set("ETH", 100n * P);
  told = [];
  rate = 0.01;
  seed = 1n;
  betas = new Map([["SOL", 1], ["ETH", 1]]);
  for (const u of [U, V]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
};
beforeEach(async () => {
  await setup();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const priceOf = (s: string): bigint => (s === "SOL" ? garuda.price : (garuda.others.get(s) ?? 0n));
const live = (s: string): Promise<Candle[]> => {
  if (garuda.mute.has(s)) return Promise.reject(new Error("down"));
  const p = priceOf(s);
  return Promise.resolve([{ time: clock.now(), open: p, high: p, low: p, close: p }]);
};
let asked: { symbol: string; timeframe: string; bars: number }[] = [];
const latest = (s: string, timeframe: string, bars: number): Promise<Candle[]> => {
  asked.push({ symbol: s, timeframe, bars });
  let p = 1e12;
  const by = s === "BTC" ? 1 : betas.get(s);
  if (by === undefined) return Promise.reject(new Error("none"));
  return Promise.resolve(Array.from({ length: 400 }, (_, i): Candle => {
    p *= 1 + by * ((((i * 7_919) % 101) - 50) / 10_000);
    const c = BigInt(Math.round(p));
    return { time: (Math.floor(clock.now() / HOUR) - 400 + i) * HOUR, open: c, high: c, low: c, close: c };
  }));
};
const make = (on: SqlDb = db, repo = new HedgeRepository(on)): HedgeService =>
  new HedgeService({ repo, data: { live, markets: garuda.markets }, store: { latest }, funding: () => (rate === null ? Promise.reject(new Error("down")) : Promise.resolve(rate)), clock, random: () => seededRandom((seed += 1n)), notify: { system: (_u, n) => (told.push(n), Promise.resolve("ntf_a")) }, wake: () => undefined });
const execution = () => {
  const data = { rules: garuda.rules, markets: garuda.markets, live: (s: string, t: string) => garuda.candles(s, t, 0, clock.now()), window: (s: string, t: string) => garuda.candles(s, t, 0, clock.now()) };
  const d = { repo: new ExecutionRepository(db), venue: garuda, data, store: new MarketStore(new MarketStoreDao(db), data, garuda, clock), vault: null, clock, random: () => seededRandom((seed += 1n)), notify: { system: () => Promise.resolve("ntf_a") }, refCode: null, reads: newAccountReads(clock), wake: () => undefined, token: () => `t${String((seed += 1n))}`, hedges: make().carriedBy };
  return { service: new ExecutionService(d), worker: new Executor(d) };
};
/** A run that holds a long in this market. */
const hold = async (symbol = "SOL", user = U, side: "long" | "short" = "long"): Promise<string> => {
  const { service, worker } = execution();
  const made = await service.create(user, book(symbol, side), "test", null);
  if (!made.ok) throw new Error(made.error.message);
  const ref = z.object({ playbook: z.string() }).parse(made.value).playbook;
  await pass(db, ref);
  const [id = "", version] = ref.split("@");
  const begun = await service.start(user, { playbook: { id, version: Number(version) }, mode: "paper" });
  if (!begun.ok) throw new Error(begun.error.message);
  const dep = z.object({ deployment: z.string() }).parse(begun.value).deployment;
  clock.advance(1_000);
  await worker.tick(dep);
  return dep;
};
const Offer = z.object({ ok: z.literal(true), market: z.string(), side: z.enum(["long", "short"]), size: z.string(), price: z.string(), value_usd: z.string(), net_after_usd: z.string(), btc_after_usd: z.string().nullable(), held_by: z.string().nullable(), fees_usd: z.string(), slippage_usd: z.string(), funding_day_usd: z.string(), loss_limit_usd: z.string(), covers: z.array(z.string()) });
const Hedge = z.object({ hedge: z.string(), status: z.string(), reason: z.string().nullable(), side: z.string(), pnl_usd: z.string(), funding_paid_usd: z.string(), covered_closed: z.boolean(), covers: z.array(z.object({ deployment: z.string(), trade: z.string() })) });
const View = z.object({
  paper: z.object({ long_usd: z.string(), short_usd: z.string(), net_usd: z.string(), btc_usd: z.string().nullable(), items: z.array(z.object({ symbol: z.string(), beta: z.number().nullable() })) }),
  venue: z.unknown(),
  hedge: Hedge.nullable(),
  offer: z.union([Offer, z.object({ ok: z.literal(false), why: z.string() })]).nullable(),
  choices: z.array(z.string()),
  note: z.string(),
});
const see = async (q: object = {}, s = make(), user = U) => {
  const r = await s.exposure(user, ExposureInput.parse(q));
  if (!r.ok) throw new Error(r.error.message);
  return View.parse(r.value);
};
const offered = async (q: object = {}) => Offer.parse((await see(q)).offer);
const yes = (o: z.output<typeof Offer>) => OpenHedgeInput.parse({ market: o.market, side: o.side, size: o.size, price: o.price, loss_limit_usd: o.loss_limit_usd });
const begin = async (q: object = {}, s = make()): Promise<string> => {
  const r = await s.open(U, yes(await offered(q)));
  if (!r.ok) throw new Error(r.error.message);
  return z.object({ hedge: z.string() }).parse(r.value).hedge;
};
const all = async (user = U) => {
  const r = await make().list(user);
  if (!r.ok) throw new Error(r.error.message);
  return z.object({ hedges: z.array(Hedge) }).parse(r.value).hedges;
};
const step = async (wait = 30_000, s = make()): Promise<void> => {
  clock.advance(wait);
  await s.tickDue();
};

describe("what is held, and a hedge against it", () => {
  it("adds up the runs, prices a hedge with every cost, and opens what was shown", async () => {
    expect((await see()).offer).toBeNull();
    await hold("SOL");
    await hold("ETH");
    betas.set("ETH", 2);
    const v = await see();
    expect(v.paper.items.map((i) => [i.symbol, i.beta])).toEqual([["SOL", 1], ["ETH", expect.closeTo(2, 1)]]);
    expect(v.choices).toEqual(["BTC", "SOL", "ETH"]);
    expect(v.venue).toBeNull();
    expect(v.note).toContain("can lose too");
    const net = Number(v.paper.net_usd);
    expect(Number(v.paper.btc_usd)).toBeGreaterThan(net * 1.4);
    const o = await offered({ keep_pct: 50 });
    expect([o.market, o.side, o.covers]).toEqual(["BTC", "short", ["SOL long", "ETH long"]]);
    expect(Number(o.net_after_usd) / net).toBeCloseTo(0.5, 2);
    // MN-HG-4: the cost is there, in full. 0.01% per eight hours paid to the short: -0.03% a day.
    expect(Number(o.fees_usd)).toBeGreaterThan(0);
    expect(Number(o.slippage_usd)).toBeGreaterThan(0);
    expect(Number(o.funding_day_usd)).toBeCloseTo(-Number(o.value_usd) * 0.0003, 1);
    const id = await begin({ keep_pct: 50 });
    const after = await see();
    expect(after.hedge).toMatchObject({ hedge: id, status: "open", side: "short", covered_closed: false });
    expect(after.offer).toBeNull();
    expect(after.paper.net_usd).toBe(o.net_after_usd);
    // It is paper: Garuda was sent nothing.
    expect(garuda.received).toEqual([]);
    expect(await make().open(U, yes(o))).toMatchObject({ ok: false });
    expect(await all(V)).toEqual([]);
    expect((await make().close(V, id)).ok).toBe(false);
    expect((await see({}, make(), V)).paper.items).toEqual([]);
  });

  it("offers nothing it cannot price or cost, and says why", async () => {
    await hold();
    const why = async (q: object = {}) => z.object({ why: z.string() }).parse((await see(q)).offer).why;
    rate = null;
    expect(await why()).toContain("funding costs cannot be read");
    rate = 0.01;
    expect(await why({ market: "DOGE" })).toContain("DOGE has no price");
    garuda.mute.add("BTC");
    expect(await why()).toContain("BTC has no price");
    garuda.mute.clear();
    betas.set("SOL", -1);
    expect(await why()).toContain("more with BTC");
    betas.delete("SOL");
    expect((await see()).paper.btc_usd).toBeNull();
    expect((await see()).offer).toMatchObject({ ok: true, btc_after_usd: null });
    clock.advance(301_000);
    expect(await why()).toContain("five minutes");
  });

  // MN-HG-1, MN-HG-2: a yes is to what was shown. When what is held or the price has moved, nothing opens.
  it("refuses a yes that no longer fits what is held", async () => {
    const dep = await hold();
    const o = await offered();
    const no = async (over: object) => {
      const r = await make().open(U, OpenHedgeInput.parse({ ...yes(o), ...over }));
      return r.ok ? "opened" : r.error.message;
    };
    expect(await no({ side: "long" })).toContain("add to what you hold");
    expect(await no({ size: "999" })).toContain("more than you hold");
    expect(await no({ price: "900" })).toContain("price has moved");
    expect(await no({ loss_limit_usd: "0.01" })).toContain("no room left");
    rate = null;
    expect(await no({})).toContain("cannot be priced");
    rate = 0.01;
    // The run closes its trade between the check and the write.
    const racing: SqlDb = { prepare: (sql) => db.prepare(sql), batch: async (all_) => {
      garuda.price = 98n * P;
      clock.advance(60_000);
      await execution().worker.tick(dep);
      return db.batch(all_);
    } };
    expect(await make(racing).open(U, yes(o))).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await all()).toEqual([]);
    expect(z.object({ n: z.number() }).parse(await db.prepare("SELECT COUNT(*) AS n FROM hedge_covers").first()).n).toBe(0);
    expect(await no({})).toContain("already cancels out");
  });

  it("two yeses open one hedge", async () => {
    await hold();
    const o = yes(await offered());
    const both = await Promise.all([make().open(U, o), make().open(U, o)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await all()).toHaveLength(1);
  });

  // Every read and write of both sides is released in an order the scheduler picks. Whichever wins, no
  // hedge is opened against a trade that had already closed, and there is never more than one (MN-HG-2).
  it("never opens against a trade that closed meanwhile, in any order", async () => {
    const seen = { opened: 0, refused: 0 };
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (s) => {
        db.close();
        await setup();
        const dep = await hold();
        const o = yes(await offered());
        const late: (string | null)[] = [];
        // The batch and the look right after it run in one go, so this is what stood at the write.
        const watched: SqlDb = { prepare: (sql) => db.prepare(sql), batch: (all_) => {
          const done = db.batch(all_);
          const state = db.prepare("SELECT json_extract(state_json, '$.memory.open.symbol') AS held, (SELECT COUNT(*) FROM hedges) AS n FROM deployments").first();
          return done.then(async (r) => {
            const at = z.object({ held: z.string().nullable(), n: z.number() }).parse(await state);
            if (r[0]?.meta.changes === 1 && at.n > 0) late.push(at.held);
            return r;
          });
        } };
        const slow = (): HedgeService => {
          const real = new HedgeRepository(watched);
          const repo = Object.assign(new HedgeRepository(watched), { fills: (u: string) => s.schedule(real.fills(u)), runs: (u: string) => s.schedule(real.runs(u)), carriedBy: (d: string) => s.schedule(real.carriedBy(d)) });
          return make(db, repo);
        };
        garuda.price = 98n * P;
        clock.advance(60_000);
        const { worker } = execution();
        const closing = s.schedule(Promise.resolve()).then(() => worker.tick(dep));
        const [a, b] = await s.waitFor(Promise.all([slow().open(U, o), slow().open(U, o), closing]));
        const won = [a, b].filter((r) => r.ok).length;
        expect(won).toBeLessThanOrEqual(1);
        expect(await all()).toHaveLength(won);
        expect(late).toEqual(won === 1 ? ["SOL"] : []);
        if (won === 1) seen.opened += 1;
        else seen.refused += 1;
      }),
      { numRuns: runs(60) },
    );
    // Both ways round were tried, or this shows nothing.
    if (runs(60) === 60) expect(Math.min(seen.opened, seen.refused)).toBeGreaterThan(0);
  });

  // MN-HG-1: when what it covers closes, it asks once and stays open.
  it("stays open when its trade closes, asks once, and closes on a yes", async () => {
    const dep = await hold();
    const id = await begin();
    await step();
    expect(told).toEqual([]);
    garuda.price = 98n * P;
    clock.advance(60_000);
    await execution().worker.tick(dep);
    await step();
    await step();
    expect(told.map((t) => t.title)).toEqual(["Close your BTC hedge?"]);
    expect((await see()).hedge).toMatchObject({ status: "open", covered_closed: true });
    garuda.others.set("BTC", 980n * P);
    garuda.mute.add("BTC");
    expect(await make().close(U, id)).toMatchObject({ ok: false });
    garuda.mute.clear();
    expect(await make().close(U, id)).toMatchObject({ ok: true });
    const [h] = await all();
    expect(h).toMatchObject({ status: "closed", reason: "Closed by you." });
    expect(Number(h?.pnl_usd)).toBeGreaterThan(0);
    expect(await make().close(U, id)).toMatchObject({ ok: false });
    expect(await make().running()).toBe(false);
  });

  it("counts funding while it runs, and catches up on what it could not read", async () => {
    await hold();
    await begin();
    rate = null;
    await step(HOUR);
    expect((await all())[0]?.funding_paid_usd).toBe("0.00");
    rate = -0.5;
    await step(HOUR);
    const paid = Number((await all())[0]?.funding_paid_usd);
    expect(paid).toBeCloseTo(Number((await see()).paper.short_usd) * 0.005 * 0.25, 1);
  });

  // MN-HG-3: its loss comes out of the same room as the run's own.
  it("holds the run it covers to the hedge's loss and size, and ends with the run's limit", async () => {
    const dep = await hold();
    await begin();
    const carried = async () => (await make().carriedBy(dep))[0];
    expect(await carried()).toMatchObject({ shareBps: 10_000, before: false });
    expect(Number((await carried())?.value)).toBeCloseTo(Number((await see()).paper.short_usd) * 1e6, -5);
    // BTC up 6% while SOL stands still: the hedge alone loses most of the day's room.
    garuda.others.set("BTC", 1_060n * P);
    await step();
    const lost = -((await carried())?.pnl ?? 0n);
    expect(lost).toBeGreaterThan(50_000_000n);
    garuda.price = (garuda.price * 9_870n) / 10_000n;
    clock.advance(30_000);
    await execution().worker.tick(dep);
    const d = await execution().service.deployment(U, dep);
    const run = z.object({ position: z.unknown(), orders: z.array(z.object({ kind: z.string(), reason: z.string() })) }).parse(d.ok ? d.value : null);
    // Its own loss was above both its stop price and its day's stop; with the hedge's it was not.
    expect(run.position).toBeNull();
    expect(run.orders.find((o) => o.kind === "close")?.reason).toMatch(/^Equity/);
    garuda.others.set("BTC", 1_061n * P);
    await step();
    const [h] = await all();
    expect(h).toMatchObject({ status: "closed", reason: "A run it covers reached its loss limit." });
    expect(await carried()).toMatchObject({ before: false, value: 0n });
    clock.advance(86_400_000);
    expect(await carried()).toMatchObject({ before: true, value: 0n });
    expect(told).toEqual([{ source: "system", severity: "notable", title: "BTC hedge closed with its run", body: `Simulated. A run it covered reached its loss limit. The hedge made -$${String(h?.pnl_usd).slice(1)}.`, links: {} }]);
  });

  it("closes itself at the loss it was opened with", async () => {
    await hold();
    await begin();
    garuda.others.set("BTC", 1_200n * P);
    await step();
    expect((await all())[0]).toMatchObject({ status: "closed", reason: "It lost $98.76, the most your guardrails had room for." });
    const lost = String((await all())[0]?.pnl_usd).slice(1);
    expect(told).toEqual([{ source: "system", severity: "notable", title: "BTC hedge closed at its limit", body: `Simulated. It lost $${lost}. That counts toward the limits of the runs it covered.`, links: {} }]);
  });

  // MN-HG-1: a hedge is for paper runs. What a venue account holds is shown apart and never hedged.
  it("keeps venue accounts apart, and covers only the side it is against", async () => {
    await hold("SOL");
    const eth = await hold("ETH");
    betas.set("DOGE", 1);
    garuda.others.set("DOGE", 10n * P);
    await hold("DOGE", U, "short");
    const v = await see({ keep_pct: 50 });
    const [long, short] = [Number(v.paper.long_usd), Number(v.paper.short_usd)];
    expect(short).toBeGreaterThan(0);
    expect(Number(v.paper.net_usd)).toBeCloseTo(long - short, 1);
    const o = Offer.parse(v.offer);
    expect([o.side, o.covers]).toEqual(["short", ["SOL long", "ETH long"]]);
    // Only the mode matters here, so the row is left without the venue account the table asks for.
    await db.prepare("PRAGMA ignore_check_constraints = ON").run();
    await db.prepare("UPDATE deployments SET mode = 'sandbox' WHERE id = ?").bind(eth).run();
    const apart = await see();
    expect(apart.paper.items.map((i) => i.symbol)).toEqual(["SOL", "DOGE"]);
    expect(apart.venue).toMatchObject({ short_usd: "0.00", items: [{ deployment: eth, name: "ETH long", mode: "sandbox", symbol: "ETH", side: "long" }] });
    // With the ETH run gone what is left on paper cancels out, whatever the venue account holds.
    expect(apart.offer).toMatchObject({ ok: false });
    await db.prepare("UPDATE deployments SET mode = 'sandbox'").run();
    expect(await see()).toMatchObject({ offer: null, paper: { net_usd: "0.00", items: [] }, choices: ["BTC"] });
  });

  it("covers shorts with a long", async () => {
    await hold("SOL", U, "short");
    expect(await offered()).toMatchObject({ side: "long", covers: ["SOL short"] });
    await begin();
    expect(await see()).toMatchObject({ paper: { net_usd: "0.00" }, hedge: { side: "long" } });
  });

  it("asks only once everything it covered has closed", async () => {
    const [sol, eth] = [await hold("SOL"), await hold("ETH")];
    const id = await begin();
    const [h] = await all();
    expect(new Map(h?.covers.map((c) => [c.deployment, c.trade]))).toEqual(new Map([[sol, "SOL"], [eth, "ETH"]]));
    garuda.price = 98n * P;
    clock.advance(60_000);
    await execution().worker.tick(sol);
    await step(0);
    expect(told).toEqual([]);
    expect((await see()).hedge?.covered_closed).toBe(false);
    garuda.others.set("ETH", 98n * P);
    clock.advance(60_000);
    await execution().worker.tick(eth);
    await step(0);
    expect(told).toEqual([{ source: "system", severity: "notable", title: "Close your BTC hedge?", body: "Simulated. What it covered has closed, so it is a trade of its own now. It stays open until you close it.", links: {} }]);
    expect((await see()).hedge).toMatchObject({ hedge: id, covered_closed: true });
  });

  // MN-HG-4: what leaving costs is shown while it is open, and is what closing then takes.
  it("shows the cost of leaving, and takes it", async () => {
    await hold();
    const id = await begin();
    const raw = async () => z.object({ hedges: z.array(z.looseObject({})) }).parse(z.object({ value: z.unknown() }).parse(await make().list(U)).value).hedges[0];
    const was = z.object({ pnl_usd: z.string(), close_cost_usd: z.string(), value_usd: z.string() }).parse(await raw());
    expect(Number(was.close_cost_usd)).toBeCloseTo(Number(was.value_usd) * 0.00085, 1);
    expect(Number(was.close_cost_usd)).toBeGreaterThan(0);
    expect(await raw()).toMatchObject({ label: "Simulated", price: "1000.00", at: clock.now(), closed_at: null });
    const r = await make().close(U, id);
    const made = z.object({ pnl_usd: z.string() }).parse(r.ok ? r.value : null).pnl_usd;
    expect(Number(made)).toBeCloseTo(Number(was.pnl_usd) - Number(was.close_cost_usd), 1);
    expect(await raw()).toMatchObject({ status: "closed", close_cost_usd: null, closed_at: clock.now() });
    expect(await make().close(U, id)).toMatchObject({ ok: false, error: { code: "conflict", message: "it is already closed" } });
    expect(await make().close(U, "hedge_aaaaaaaaaa")).toMatchObject({ ok: false, error: { code: "not_found", message: "no such hedge" } });
  });

  it("will not open on an old price, or past the leverage a run has left", async () => {
    const dep = await hold();
    const o = yes(await offered());
    const why = async () => {
      const r = await make().open(U, o);
      return r.ok ? "opened" : r.error.message;
    };
    const policy = async (x100: number) => db.prepare("UPDATE deployments SET policy_json = json_set(policy_json, '$.max_leverage_x100', ?) WHERE id = ?").bind(x100, dep).run();
    const kept = z.object({ n: z.number() }).parse(await db.prepare("SELECT json_extract(policy_json, '$.max_leverage_x100') AS n FROM deployments").first()).n;
    const held = Number((await see()).paper.net_usd);
    // Half as much again as it holds: the hedge offered shrinks to that, and the yes to the whole is refused.
    await policy(Math.ceil((held * 1.5 * 100) / 5_000));
    expect(await why()).toBe("your leverage limit leaves no space for it now");
    expect((await see()).offer).toMatchObject({ ok: true, held_by: "leverage" });
    await policy(kept);
    clock.advance(301_000);
    expect(await why()).toBe("the price of something you hold has not been read for five minutes");
    clock.advance(-1_000);
    expect(await why()).toBe("opened");
  });

  it("keeps the last price it read, and lists no market when none can be read", async () => {
    await hold();
    await begin();
    const marked = async () => z.object({ n: z.number(), funding_at: z.number() }).parse(await db.prepare("SELECT marked_at AS n, funded_at AS funding_at FROM hedges").first());
    const was = await marked();
    garuda.mute.add("BTC");
    garuda.others.set("BTC", 1_200n * P);
    await step();
    expect((await marked()).n).toBe(was.n);
    expect((await all())[0]?.status).toBe("open");
    garuda.mute.clear();
    garuda.others.set("BTC", 1_001n * P);
    await step();
    expect((await marked()).n).toBe(clock.now());
    Object.assign(garuda, { markets: () => Promise.reject(new Error("down")) });
    expect((await see()).choices).toEqual([]);
  });

  it("reads dollars, sizes and markets whole, or not at all", () => {
    const good = { market: "BTC", side: "short", size: "1.5", price: "100.25", loss_limit_usd: "5" };
    expect(OpenHedgeInput.parse(good)).toEqual(good);
    for (const k of ["size", "price", "loss_limit_usd"]) for (const bad of ["x1", "1x", "-1", "1.", "", "1e3", " 1"]) expect(OpenHedgeInput.safeParse({ ...good, [k]: bad }).success, `${k} ${bad}`).toBe(false);
    for (const bad of ["btc", "aBTC", "BTC-1", "B", ""]) expect(OpenHedgeInput.safeParse({ ...good, market: bad }).success, bad).toBe(false);
    expect(ExposureInput.parse({})).toEqual({ market: "BTC", keep_pct: 0 });
    expect(HedgeRef.safeParse({ hedge: "hedge_aaaaaaaaaa" }).success).toBe(true);
    for (const bad of [{}, { hedge: "dep_aaaaaaaaaa" }]) expect(HedgeRef.safeParse(bad).success).toBe(false);
  });

  it("measures BTC moves on thirty days of hours, and lists only markets that trade", async () => {
    await hold();
    asked = [];
    await see();
    expect(asked.length).toBeGreaterThan(0);
    for (const a of asked) expect(a).toMatchObject({ timeframe: "1h", bars: 722 });
    const real = await garuda.markets();
    Object.assign(garuda, { markets: () => Promise.resolve(real.filter((m) => m.symbol !== "BTC")) });
    expect((await see()).choices).toEqual(["SOL"]);
    Object.assign(garuda, { markets: () => Promise.resolve(real.map((m) => ({ ...m, tradable: m.symbol !== "BTC" }))) });
    const v = await see();
    expect(v.choices).toEqual(["SOL"]);
    expect(v.offer).toMatchObject({ ok: false });
  });

  // MN-HG-2, MN-HG-3: the yes is held to what the rules allow now, not to what it says.
  it("caps the loss at what is left, and checks BTC again at the yes", async () => {
    await hold();
    const o = await offered();
    betas.set("SOL", -1);
    expect(await make().open(U, yes(o))).toMatchObject({ ok: false, error: { message: "what you hold has changed: it would make you move more with BTC, not less" } });
    betas.set("SOL", 1);
    const r = await make().open(U, { ...yes(o), loss_limit_usd: "99999" });
    expect(r).toMatchObject({ ok: true, value: { label: "Simulated", note: `Open on paper. It closes when you close it, or by itself if it loses $${o.loss_limit_usd} or a run it covers reaches its loss limit.` } });
  });

  it("says what it made when it ends with its run in profit", async () => {
    const dep = await hold();
    await begin();
    // Its day's stop is $5 now, and SOL's fall costs it about $9; BTC falls further, so the hedge gains more.
    await db.prepare("UPDATE deployments SET policy_json = json_set(policy_json, '$.daily_stop_bps', 10)").run();
    garuda.others.set("BTC", 950n * P);
    garuda.price = (garuda.price * 9_850n) / 10_000n;
    clock.advance(30_000);
    await execution().worker.tick(dep);
    await step();
    const [h] = await all();
    expect(h).toMatchObject({ status: "closed", reason: "A run it covers reached its loss limit." });
    expect(Number(h?.pnl_usd)).toBeGreaterThan(10);
    expect(told.map((t) => t.body)).toEqual([`Simulated. A run it covered reached its loss limit. The hedge made $${String(h?.pnl_usd)}.`]);
  });

  it("one hedge that cannot be written does not hold up another", async () => {
    await hold();
    await begin();
    await hold("SOL", V);
    const o = Offer.parse((await see({}, make(), V)).offer);
    expect((await make().open(V, yes(o))).ok).toBe(true);
    garuda.others.set("BTC", 1_200n * P);
    const real = new HedgeRepository(db);
    const first = (await all())[0]?.hedge;
    const broken = Object.assign(new HedgeRepository(db), { write: (...a: Parameters<HedgeRepository["write"]>) => (a[0].id === first ? Promise.reject(new Error("full")) : real.write(...a)) });
    await step(30_000, make(db, broken));
    expect([(await all())[0]?.status, (await all(V))[0]?.status]).toEqual(["open", "closed"]);
    expect(vi.mocked(console.error).mock.calls.flat().join()).toMatch(/^hedges: hedge_\w+: full$/);
  });

  it("a crash at any statement of opening leaves nothing, and the next yes opens it whole", async () => {
    await hold();
    await hold("ETH");
    const o = yes(await offered());
    for (let at = 0; at < 3; at += 1) {
      const torn: SqlDb = { prepare: (sql) => db.prepare(sql), batch: (all_) => db.batch([...all_.slice(0, at), db.prepare("INSERT INTO nowhere VALUES (1)")]) };
      await expect(make(torn).open(U, o)).rejects.toThrow();
      expect(await all()).toEqual([]);
    }
    expect((await make().open(U, o)).ok).toBe(true);
    expect((await all())[0]?.covers).toHaveLength(2);
  });

  it("two workers and a person write one ending", async () => {
    await hold();
    const id = await begin();
    garuda.others.set("BTC", 1_200n * P);
    clock.advance(30_000);
    await Promise.all([make().tickDue(), make().tickDue(), make().close(U, id)]);
    expect((await all())[0]?.status).toBe("closed");
    expect(told.length).toBeLessThanOrEqual(1);
  });
});

// The reference: one hedge or none. It opens only on a yes to an offer, and ends on a yes, or when
// closing it would lose its limit. It keeps no money of its own, only what may be open.
interface Model { open: boolean; ended: number }
type Real = { limit: number; id: string };
abstract class Cmd implements fc.AsyncCommand<Model, Real> {
  check = (_m: Readonly<Model>): boolean => true;
  abstract act(m: Model, r: Real): Promise<void>;
  async run(m: Model, r: Real): Promise<void> {
    await this.act(m, r);
    const hedges = await all();
    expect(hedges.filter((h) => h.status === "open")).toHaveLength(m.open ? 1 : 0);
    expect(hedges.filter((h) => h.status === "closed")).toHaveLength(m.ended);
  }
}
class Yes extends Cmd {
  override async act(m: Model, r: Real): Promise<void> {
    const { offer } = await see();
    if (m.open) return expect(offer).toBeNull();
    if (offer?.ok !== true) return;
    expect((await make().open(U, yes(offer))).ok).toBe(true);
    r.id = (await all()).find((h) => h.status === "open")?.hedge ?? "";
    r.limit = Number(offer.loss_limit_usd);
    m.open = true;
  }
  override toString = (): string => "yes";
}
class Close extends Cmd {
  override async act(m: Model): Promise<void> {
    const h = (await all()).find((x) => x.status === "open");
    const r = await make().close(U, h?.hedge ?? "hedge_aaaaaaaaaa");
    expect(r.ok).toBe(m.open);
    if (m.open) m.ended += 1;
    m.open = false;
  }
  override toString = (): string => "close";
}
class Move extends Cmd {
  constructor(readonly bps: number) {
    super();
  }
  override async act(m: Model, r: Real): Promise<void> {
    garuda.others.set("BTC", (priceOf("BTC") * BigInt(10_000 + this.bps)) / 10_000n);
    // The run is stepped, so its price stays fresh; SOL stands still.
    clock.advance(30_000);
    const { worker } = execution();
    const runs_ = await db.prepare("SELECT id FROM deployments").all();
    for (const { id } of z.array(z.object({ id: z.string() })).parse(runs_.results)) await worker.tick(id);
    await make().tickDue();
    const h = (await all()).find((x) => x.hedge === r.id);
    if (!m.open || h?.status !== "closed") return;
    // It ended by itself: only a limit does that.
    expect(h.reason).toMatch(/lost \$|loss limit/);
    if (h.reason?.includes("the most") === true) expect(-Number(h.pnl_usd)).toBeGreaterThanOrEqual(r.limit - 0.02);
    m.open = false;
    m.ended += 1;
  }
  override toString = (): string => `move ${String(this.bps)}`;
}
describe("a hedge against its reference", () => {
  it("opens and ends only on a yes or a limit, in any order (MN-HG-1)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.commands([fc.constant(new Yes()), fc.constant(new Close()), fc.integer({ min: -900, max: 900 }).map((b) => new Move(b))], { maxCommands: 14 }), async (cmds) => {
        await hold();
        try {
          await fc.asyncModelRun(() => ({ model: { open: false, ended: 0 }, real: { limit: 0, id: "" } }), cmds);
        } finally {
          db.close();
          await setup();
        }
      }),
      { numRuns: runs(40) },
    );
  });
});
