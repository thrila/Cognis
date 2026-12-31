import fc from "fast-check";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeGaruda, HOUR } from "../../test/fake-garuda.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { BacktestRecord, csvOf, ENGINE } from "../core/record.js";
import { parseFile } from "../core/playbook.js";
import { canonicalJson } from "../core/report.js";
import { seededRandom } from "../core/random.js";
import type { Candle } from "../model/venue.js";
import { fixedClock } from "../platform/clock.js";
import { ExecutionRepository } from "../repository/execution.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { CheckRecordInput, EvidenceService, OptimiseInput } from "./evidence.js";
import { BacktestPlaybookInput, ExecutionService, newAccountReads } from "./execution.js";
import { MarketStore } from "./market-store.js";

const T0 = 20_000 * 24 * HOUR + HOUR;
const U = "usr_aaaaaaaaaa";
/** Buys dips in prices that go up and down, so it both wins and loses. */
const FILE = `name = "Waves"
universe = ["SOL", "ETH"]
timeframe = "1h"
fast = param(5, min=2, max=20, step=1, label="Fast")
stop = param(2, min=1, max=6, step=0.5, label="Stop")
aim = param(2, min=1, max=6, step=0.5, label="Aim")
on = param(True, label="On")
def on_bar():
    if signal("dip", close < sma(close, fast) and on):
        go_long(stop=stop, target=aim)
`;
const wave = (time: number, base: number): bigint => BigInt(Math.round((base + base * 0.06 * Math.sin(time / HOUR / 9) + base * 0.02 * Math.sin(time / HOUR / 2.3)) * 1e8));
const bar = (time: number, base: number): Candle => {
  const [open, close] = [wave(time, base), wave(time + HOUR, base)];
  const pad = open / 200n;
  return { time, open, close, high: (open > close ? open : close) + pad, low: (open < close ? open : close) - pad };
};

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let execution: ExecutionService;
let evidence: EvidenceService;
/** What the venue says a bar was, when it differs from the wave. */
let edit: (c: Candle) => Candle;
let down: boolean;
beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(T0);
  edit = (c) => c;
  down = false;
  const g = new FakeGaruda(clock);
  g.others.set("ETH", 2_000n * 100_000_000n);
  const candles = (s: string, _t: string, from: number, to: number): Promise<Candle[]> => {
    if (down) return Promise.reject(new Error("down"));
    const start = Math.max(Math.ceil(from / HOUR) * HOUR, T0 - HOUR - 900 * HOUR);
    return Promise.resolve(Array.from({ length: Math.max(0, Math.ceil((Math.min(to, clock.now()) - start) / HOUR)) }, (_, i) => edit(bar(start + i * HOUR, s === "ETH" ? 2_000 : 100))));
  };
  g.candles = candles;
  const data = { rules: g.rules, markets: g.markets, live: (s: string, t: string) => candles(s, t, 0, clock.now()), window: (s: string, t: string) => candles(s, t, 0, clock.now()) };
  const store = new MarketStore(new MarketStoreDao(db), data, g, clock);
  let seed = 1n;
  await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
  execution = new ExecutionService({ repo: new ExecutionRepository(db), venue: g, data, store, vault: null, clock, random: () => seededRandom(seed++), notify: { system: () => Promise.resolve("ntf_aaaaaaaaaa") }, refCode: null, reads: newAccountReads(clock), wake: () => undefined });
  evidence = new EvidenceService(execution, store);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const value = <T extends z.ZodType>(schema: T, r: { ok: boolean; value?: unknown; error?: unknown }): z.output<T> => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return schema.parse(r.value);
};
const Tested = z.object({ fingerprint: z.string(), record: z.unknown().optional(), data: z.object({ from: z.number(), to: z.number(), bars: z.number() }), result: z.object({ net_pnl: z.string(), trades: z.number(), from: z.number(), to: z.number() }) });
const Checked = z.object({ same: z.boolean(), record_whole: z.boolean(), engine_same: z.boolean(), result_same: z.boolean(), bars: z.array(z.object({ symbol: z.string(), same: z.boolean(), bars: z.number() })), why: z.string(), now: z.object({ net_pnl: z.string(), trades: z.number() }) });
const Tried = z.object({ parts: z.number(), tests_planned: z.number(), luck_bar: z.number(), left_out: z.number(), data: z.object({ to: z.number(), bars: z.number() }), axes: z.array(z.object({ name: z.string(), values: z.array(z.number()) })), tests: z.array(z.object({ n: z.number(), own: z.boolean(), values: z.array(z.number()), trades: z.number(), net_pnl: z.string(), t: z.number().nullable(), noise: z.array(z.string()), thirds: z.array(z.number().nullable()), curve: z.array(z.number()) })) });
type Wire = Readonly<Record<string, unknown>>;
const test = async (over: Wire = {}) => value(Tested, await execution.backtest(U, BacktestPlaybookInput.parse({ draft: { source: FILE }, record: true, ...over })));
const check = async (record: unknown) => evidence.check(CheckRecordInput.parse({ record }));
const playbookFor = (source: string) => {
  const r = parseFile({ source });
  if (!r.ok) throw new Error("the test's own file does not read");
  return r.playbook;
};
const sealed = async (): Promise<number> => value(z.number(), await execution.sealAt(playbookFor(FILE)));
/** A record changed by hand and given a fingerprint that fits it again. */
const forge = (record: unknown, change: (r: Record<string, unknown>) => void): unknown => {
  const { fingerprint: _, ...body } = z.record(z.string(), z.unknown()).parse(structuredClone(record));
  change(body);
  return { ...body, fingerprint: createHash("sha256").update(canonicalJson(body)).digest("hex") };
};

describe("a period", () => {
  it("MN-PE-1: is cut from what is not sealed, for every kind of test", async () => {
    const all = await test();
    const seal = await sealed();
    expect([all.data.to, all.data.bars]).toEqual([seal, 721]);
    const last = await test({ period: { bars: 100, to: 8.64e15 } });
    expect(last.data).toMatchObject({ bars: 100, to: seal });
    const [from, to] = [all.data.from + 200 * HOUR, all.data.from + 500 * HOUR];
    const mid = await test({ period: { from, to } });
    expect(mid.data).toMatchObject({ from, to, bars: 300 });
    const record = BacktestRecord.parse(mid.record);
    expect(record.result.trades.length).toBe(mid.result.trades);
    for (const t of record.result.trades) expect(t.opened_at >= from && t.closed_at < to).toBe(true);
    const Data = z.object({ markets: z.array(z.object({ bars: z.number(), to: z.number() })) });
    expect(value(Data, await execution.sweep(U, { draft: { source: FILE }, program: "squire", period: { from, to } })).markets.map((m) => [m.bars, m.to])).toEqual([[300, to], [300, to]]);
    const Tiers = z.object({ tiers: z.array(z.object({ result: z.object({ from: z.number(), to: z.number() }) })) });
    expect(value(Tiers, await execution.match(U, { draft: { source: FILE }, period: { from, to } })).tiers.map((t) => [t.result.from, t.result.to])).toEqual([[from, to], [from, to], [from, to]]);
    expect(await execution.backtest(U, BacktestPlaybookInput.parse({ draft: { source: FILE }, period: { from: seal } }))).toMatchObject({ ok: false, error: { path: "period" } });
    expect(await execution.backtest(U, BacktestPlaybookInput.parse({ draft: { source: FILE }, period: { from, to: from + 49 * HOUR } }))).toMatchObject({ ok: false, error: { message: "that period has 49 1h bars; a test needs 50" } });
  });
  it("is refused when it makes no sense", () => {
    const ok = (period: unknown): boolean => BacktestPlaybookInput.safeParse({ period }).success;
    expect([ok({}), ok({ from: 1, to: 2 }), ok({ bars: 50, to: 9 }), ok({ from: 2, to: 2 }), ok({ from: 1, bars: 50 }), ok({ bars: 49 }), ok({ from: -1 }), ok({ until: 1 })]).toEqual([true, true, true, false, false, false, false, false]);
  });
});

describe("a record", () => {
  it("names every bar and trade, and adds up", async () => {
    const t = await test();
    const r = BacktestRecord.parse(t.record);
    expect(r.fingerprint).toBe(t.fingerprint);
    expect((await test({ record: undefined })).record).toBeUndefined();
    // The SHA-256 is of the same bars as CSV, worked out here without Cognis's own hashing.
    const sol = Array.from({ length: 721 }, (_, i) => bar(t.data.from + i * HOUR, 100));
    expect(r.bars[0]).toEqual({ symbol: "SOL", max_leverage: r.bars[0]?.max_leverage, from: t.data.from, to: t.data.to, count: 721, sha256: createHash("sha256").update(csvOf(sol)).digest("hex") });
    expect(csvOf(sol).split("\n")[0]).toBe("time,open,high,low,close");
    const micro = (v: string): bigint => {
      const [whole = "0", part = ""] = v.replace("-", "").split(".");
      return (v.startsWith("-") ? -1n : 1n) * BigInt(whole + part.padEnd(6, "0"));
    };
    expect(r.result.trades.length).toBeGreaterThan(20);
    expect(r.result.trades.reduce((n, x) => n + micro(x.pnl), 0n)).toBe(micro(r.result.net_pnl));
    expect(5_000_000_000n + micro(r.result.net_pnl)).toBe(micro(r.result.final_equity));
  });
  // MN-VF-3. If this fails, a change has altered what a backtest says: raise ENGINE, then pin the new values.
  it("MN-VF-3: the engine's number stands for these exact results", async () => {
    const r = BacktestRecord.parse((await test()).record);
    expect({ engine: ENGINE, result: createHash("sha256").update(canonicalJson(r.result)).digest("hex").slice(0, 16) }).toEqual({ engine: 1, result: "456d80697b7b4571" });
  });
  it("is the same when run again, also after new bars came and for a period", async () => {
    for (const period of [undefined, { bars: 200 }]) {
      const t = await test({ period });
      expect(value(Checked, await check(t.record))).toMatchObject({ same: true, record_whole: true, engine_same: true, result_same: true, bars: [{ symbol: "SOL", same: true }, { symbol: "ETH", same: true }], now: { trades: t.result.trades } });
      clock.advance(30 * HOUR);
      expect(value(Checked, await check(JSON.parse(JSON.stringify(t.record)))).same).toBe(true);
    }
  });
  it("MN-VF-1: says which part is not the same", async () => {
    const { record } = await test();
    // Changed, with its old fingerprint.
    const altered = structuredClone(BacktestRecord.parse(record));
    altered.result.net_pnl = "999.00";
    const wire = z.record(z.string(), z.unknown()).parse(record);
    expect(value(Checked, await check({ ...wire, result: altered.result }))).toMatchObject({ same: false, record_whole: false, why: "The record was changed after it was made." });
    // Changed, with a fingerprint made to fit: the run itself gives it away.
    const forged = forge(record, (r) => void (r["result"] = altered.result));
    expect(value(Checked, await check(forged))).toMatchObject({ same: false, record_whole: true, result_same: false, why: "The same prices gave another result. The record does not say what this strategy did." });
    expect(value(Checked, await check(forge(record, (r) => void ((r["result"] = altered.result), (r["engine"] = 99)))))).toMatchObject({ same: false, engine_same: false, why: "Cognis has changed how it tests since this record was made. Run the backtest again for a new one." });
    // One price of one market is a hair different now.
    edit = (c) => (c.time === altered.bars[1]?.from && c.close > 10n ** 11n ? { ...c, open: c.open + 1n } : c);
    expect(value(Checked, await check(record))).toMatchObject({ same: false, record_whole: true, bars: [{ same: true }, { same: false }], why: "Some of the prices it used are not the ones stored now, so it cannot be repeated exactly." });
    down = true;
    expect((await check(record)).ok).toBe(false);
  });
  it("MN-VF-2: is refused when it reaches a sealed bar, and when it does not fit together", async () => {
    const { record } = await test();
    const Bars = z.array(z.object({ symbol: z.string(), max_leverage: z.number(), from: z.number(), to: z.number(), count: z.number(), sha256: z.string() }));
    const move = (by: number, all = false) => forge(record, (r) => (r["bars"] = Bars.parse(r["bars"]).map((b, i) => (i === 0 || all ? { ...b, to: b.to + by } : b))));
    expect(await check(move(HOUR))).toMatchObject({ ok: false, error: { message: "this record reaches bars that are still kept back for validation" } });
    expect(await check(move(1))).toMatchObject({ ok: false });
    expect(await check(move(9_000 * HOUR))).toMatchObject({ ok: false, error: { message: "a check plays at most 3200 bars" } });
    expect(await check(move(-721 * HOUR, true))).toMatchObject({ ok: false });
    const odd: ((r: Record<string, unknown>) => void)[] = [
      (r) => (r["timeframe"] = "4h"),
      (r) => (r["bars"] = Bars.parse(r["bars"]).slice(0, 1)),
      (r) => (r["bars"] = Bars.parse(r["bars"]).map((b) => ({ ...b, symbol: "SOL" }))),
      (r) => (r["policy"] = { ...z.record(z.string(), z.unknown()).parse(r["policy"]), drawdown_stop_bps: 9_000 }),
    ];
    for (const change of odd) expect(await check(forge(record, change))).toMatchObject({ ok: false, error: { message: "this record does not fit together" } });
    expect(await check(forge(record, (r) => (r["strategy"] = { source: "name = 1 +" })))).toMatchObject({ ok: false, error: { message: "the strategy in this record cannot be read" } });
    const zero = forge(record, (r) => (r["program"] = { ...z.record(z.string(), z.unknown()).parse(r["program"]), accountSize: "0" }));
    expect(CheckRecordInput.safeParse({ record: zero }).success).toBe(false);
  });
  // Invariant: a check that could read a sealed bar is always refused, and one that could not never is for that reason.
  it("MN-VF-2: holds for any end a record claims", async () => {
    const { record } = await test();
    const seal = await sealed();
    const Bars = z.array(z.record(z.string(), z.unknown()));
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.integer({ min: -100, max: 1_000 }), fc.integer({ min: -100 * HOUR, max: 1_000 * HOUR })), async (by) => {
        const r = await check(forge(record, (x) => (x["bars"] = Bars.parse(x["bars"]).map((b) => ({ ...b, to: seal + by })))));
        expect(!r.ok && r.error.message.includes("kept back")).toBe(by > 0);
      }),
      { numRuns: 40, examples: [[0], [1]] },
    );
  });
});

describe("an optimisation", () => {
  const run = async (over: Wire = {}) => evidence.optimise(U, OptimiseInput.parse({ draft: { source: FILE }, ...over }));
  it("MN-OP-1, MN-OP-2: tries its plan once over its parts, before the seal, and says how many", async () => {
    const first = value(Tried, await run({ tests: 27 }));
    expect(first).toMatchObject({ parts: 3, tests_planned: 27, luck_bar: 2.57, data: { to: await sealed(), bars: 721 } });
    expect(first.axes.map((a) => a.name)).toEqual(["fast", "stop", "aim"]);
    const rest = await Promise.all([2, 1].map(async (part) => value(Tried, await run({ tests: 27, part }))));
    const all = [first, ...rest].flatMap((p) => p.tests);
    expect(all.length + [first, ...rest].reduce((n, p) => n + p.left_out, 0)).toBe(27);
    expect(new Set(all.map((t) => t.n)).size).toBe(all.length);
    expect(all.filter((t) => t.own)).toMatchObject([{ n: 0, values: [5, 2, 2] }]);
    // The first is the file as it is: the same as testing it alone.
    const alone = await test();
    expect(all.find((t) => t.own)).toMatchObject({ net_pnl: BacktestRecord.parse(alone.record).result.net_pnl.replace(/(\.\d\d)\d*$/, "$1"), trades: alone.result.trades });
    expect(all.every((t) => t.curve.length > 10 && t.thirds.length === 3)).toBe(true);
    expect(new Set(all.map((t) => t.net_pnl)).size).toBeGreaterThan(10);
    expect(await run({ tests: 27, part: 3 })).toMatchObject({ ok: false, error: { path: "part" } });
  });
  it("keeps to the variables, bounds, period and number of trades asked for", async () => {
    const r = value(Tried, await run({ over: [{ name: "stop", min: 3, max: 4 }], min_trades: 200, period: { bars: 100 } }));
    expect(r).toMatchObject({ parts: 1, tests_planned: 4, data: { bars: 100 }, axes: [{ name: "stop", values: [3, 3.5, 4] }] });
    expect(r.tests.map((t) => t.values)).toEqual([[2], [3], [3.5], [4]]);
    expect(r.tests.every((t) => t.noise.includes("few_trades"))).toBe(true);
    expect(await run({ over: [{ name: "stop", min: 7 }] })).toMatchObject({ ok: false, error: { message: "stop has no values between those bounds", fix: "it goes from 1 to 6" } });
    expect(await run({ over: [{ name: "on" }] })).toMatchObject({ ok: false, error: { message: "the file has no number called on", fix: "its variables with a range: fast, stop, aim" } });
    expect(await run({ draft: { source: FILE.replace(/^(fast|stop|aim) = .*$/gm, "$1 = 3") } })).toMatchObject({ ok: false, error: { path: "draft.source" } });
    expect(OptimiseInput.safeParse({ over: [{ name: "a" }, { name: "a" }] }).success).toBe(false);
    expect([17, 18, 144, 145].map((tests) => OptimiseInput.safeParse({ tests }).success)).toEqual([false, true, true, false]);
  });
});

describe("files that read volume and other markets", () => {
  const VOLUME = `name = "V"\nuniverse = ["SOL"]\ntimeframe = "1h"\n\ndef on_bar():\n    if volume > sma(volume, 5) and market("ETH", change(close, 3)) > 0:\n        go_long(stop=1, target=2)\n`;
  const LISTED = T0 - 501 * HOUR;
  const since = (at: number) => (c: Candle): Candle => (c.time < at ? c : { ...c, volume: BigInt(1 + (c.time / HOUR) % 7) * 100_000_000n });
  const Body = z.object({ bars: z.array(z.object({ symbol: z.string(), from: z.number(), sha256: z.string() })) });
  const ask = (over: Wire = {}) => execution.backtest(U, BacktestPlaybookInput.parse({ draft: { source: VOLUME }, record: true, ...over }));

  it("MN-WL-1: starts after the bars that have none, and refuses dates that reach them", async () => {
    edit = since(LISTED);
    const r = value(Tested, await ask());
    expect(r.data.from).toBe(LISTED);
    expect(r.result.trades).toBeGreaterThan(0);
    // The same file without volume still starts where the prices do.
    expect((await test()).data.from).toBeLessThan(LISTED);
    const day = new Date(LISTED).toISOString().slice(0, 16).replace("T", " ");
    expect(await ask({ period: { from: LISTED - HOUR } })).toMatchObject({ ok: false, error: { code: "conflict", path: "period", message: `the 1h bars of SOL before ${day} UTC have no volume, and this file reads volume` } });
    expect((await ask({ period: { from: LISTED } })).ok).toBe(true);
  });
  it("MN-WL-1: is refused when there is no volume at all", async () => {
    expect(await ask()).toMatchObject({ ok: false, error: { code: "conflict", message: expect.stringContaining("have no volume") } });
  });
  it("MN-VF-1: has every market it read in its record, volume and all, and checks", async () => {
    edit = since(0);
    const r = value(Tested, await ask());
    expect(Body.parse(r.record).bars.map((b) => b.symbol)).toEqual(["SOL", "ETH"]);
    expect(value(Checked, await check(r.record))).toMatchObject({ same: true });
    // The other market's volume is not a price, and still part of what the test ran on.
    edit = (c) => ({ ...since(0)(c), ...(c.close > 1_000n * 100_000_000n ? { volume: 5n } : {}) });
    expect(value(Checked, await check(r.record))).toMatchObject({ same: false, bars: [{ symbol: "SOL", same: true }, { symbol: "ETH", same: false }] });
    edit = (c) => c;
    expect(await check(r.record)).toMatchObject({ ok: false, error: { message: expect.stringContaining("volume") } });
    // A record that leaves out a market the file reads does not fit together.
    const less = forge(r.record, (b) => (b["bars"] = Body.parse(r.record).bars.slice(0, 1).map((x) => ({ ...x, max_leverage: 10, to: r.data.to, count: 10 }))));
    expect(await check(less)).toMatchObject({ ok: false, error: { message: "this record does not fit together" } });
  });
});
