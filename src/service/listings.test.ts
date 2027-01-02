import { StrategyLogRepository } from "../repository/strategy-log.js";
import { StrategyLogService } from "./strategy-log.js";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeGaruda, HOUR } from "../../test/fake-garuda.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { EXAMPLE_PLAYBOOK } from "../core/playbook.js";
import { seededRandom } from "../core/random.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { base58Encode } from "../model/base58.js";
import { fixedClock } from "../platform/clock.js";
import { newPaymentReader, payLink, USDC_MINT, type Payment } from "../platform/solana-pay.js";
import { ExecutionRepository } from "../repository/execution.js";
import { ListingRepository } from "../repository/listings.js";
import { ExecutionService, newAccountReads } from "./execution.js";
import { Executor } from "./executor.js";
import { ListInput, ListingService } from "./listings.js";
import { MarketStore } from "./market-store.js";

const AUTHOR = "usr_aaaaaaaaaa";
const BUYER = "usr_bbbbbbbbbb";
const OTHER = "usr_cccccccccc";
const PAY_TO = base58Encode(new Uint8Array(32).fill(9));
const SECRET_VALUE = 0.0123;
const RULES = { ...EXAMPLE_PLAYBOOK, entry: { any: [{ metric: "price", op: ">", value: SECRET_VALUE }] } };

let db: TestDb;
let garuda: FakeGaruda;
let clock: ReturnType<typeof fixedClock>;
let execution: ExecutionService;
let executor: Executor;
let listings: ListingService;
let chain: Payment[];
let seed = 1n;

beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(20_000 * 86_400_000 + HOUR);
  garuda = new FakeGaruda(clock);
  chain = [];
  for (const u of [AUTHOR, BUYER, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  const candles = (s: string, t: string) => garuda.candles(s, t, 0, clock.now());
  const data = { rules: garuda.rules, markets: garuda.markets, live: candles, window: candles };
  const repo = new ExecutionRepository(db);
  const deps = { repo, venue: garuda, data, store: new MarketStore(new MarketStoreDao(db), data, garuda, clock), vault: null, clock, random: () => seededRandom(seed++), notify: { system: () => Promise.resolve("ntf_aaaaaaaaaa") }, refCode: null, reads: newAccountReads(clock), wake: () => undefined, token: () => `t${String(seed++)}` };
  execution = new ExecutionService(deps);
  executor = new Executor(deps);
  listings = new ListingService({ listings: new ListingRepository(db), execution: repo, runner: execution, payments: { find: () => Promise.resolve(chain) }, clock, random: deps.random, bytes: () => new Uint8Array(32).fill(Number(seed++ % 250n) + 1) });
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
const Status = z.object({ status: z.string(), pay: z.object({ link: z.string() }).nullable() });
const made = async (validate = true, spec: unknown = RULES): Promise<string> => {
  const { playbook } = value(z.object({ playbook: z.string() }), await execution.create(AUTHOR, spec, "test", null));
  if (validate) {
    garuda.rising = true;
    const ref = { id: playbook.split("@")[0] ?? "", version: 1 };
    expect(value(z.object({ result: z.object({ passed: z.boolean() }) }), await execution.prove(AUTHOR, { playbook: ref, program: "squire" })).result.passed).toBe(true);
    garuda.rising = false;
  }
  return playbook;
};
const put = async (over: { price_usdc?: number; pay_to?: string } = {}, spec: unknown = RULES): Promise<{ id: string; playbook: string }> => {
  const playbook = await made(true, spec);
  return { playbook, id: value(z.object({ listing: z.string() }), await listings.list(AUTHOR, ListInput.parse({ playbook, title: "Steady climb", author: "ridge", ...over }))).listing };
};

describe("the board", () => {
  it("MN-LB-1: shows results, never the rules, the playbook or who wrote it", async () => {
    const { playbook } = await put();
    const board = await listings.board();
    expect(board.entries).toHaveLength(1);
    expect(board.entries[0]).toMatchObject({ rank: 1, title: "Steady climb", author: "ridge", symbol: "SOL", times_sealed_piece_played: 1 });
    const seen = JSON.stringify(board);
    for (const secret of [AUTHOR, playbook.split("@")[0] ?? "?", String(SECRET_VALUE), "stop_loss", "entry"]) expect(seen).not.toContain(secret);
  });
  it("MN-LB-1: refuses a version that has not passed, someone else's, and a second listing", async () => {
    const plain = await made(false);
    expect(await listings.list(AUTHOR, ListInput.parse({ playbook: plain, title: "a", author: "b" }))).toMatchObject({ ok: false, error: { code: "conflict" } });
    const { playbook } = await put();
    expect(await listings.list(OTHER, ListInput.parse({ playbook, title: "a", author: "b" }))).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await listings.list(AUTHOR, ListInput.parse({ playbook, title: "a", author: "b" }))).toMatchObject({ ok: false, error: { message: "this playbook is already listed" } });
  });
  it("only its author can withdraw it, and it can be listed again after", async () => {
    const { id, playbook } = await put();
    expect((await listings.withdraw(OTHER, id)).ok).toBe(false);
    expect((await listings.withdraw(AUTHOR, id)).ok).toBe(true);
    expect((await listings.board()).entries).toEqual([]);
    expect((await listings.ask(BUYER, id, "")).ok).toBe(false);
    expect((await listings.list(AUTHOR, ListInput.parse({ playbook, title: "a", author: "b" }))).ok).toBe(true);
  });
  it("takes a price and an address together or not at all", () => {
    const base = { playbook: "play_aaaaaaaaaa@1", title: "a", author: "b" };
    expect(ListInput.safeParse({ ...base, price_usdc: 5 }).success).toBe(false);
    expect(ListInput.safeParse({ ...base, pay_to: PAY_TO }).success).toBe(false);
    expect(ListInput.safeParse({ ...base, price_usdc: 5, pay_to: "nope" }).success).toBe(false);
    expect(ListInput.safeParse({ ...base, price_usdc: 5, pay_to: PAY_TO }).success).toBe(true);
    expect(ListInput.safeParse({ ...base, title: "a\u202Eb" }).success).toBe(false);
  });
});

describe("access", () => {
  it("MN-LG-5: a follower's log shows the trades, and neither the names of the signals nor the notes", async () => {
    const source = `name = "Mine"
timeframe = "1h"
universe = ["SOL"]
def on_bar():
    note("private note", close)
    if signal("private signal", close > 0.0123) and not position.open:
        go_long(stop=1.5, target=3)
`;
    const { id } = await put({}, { source });
    value(Status, await listings.ask(BUYER, id, ""));
    await listings.answer(AUTHOR, id, { user: BUYER, allow: true });
    const run = value(z.object({ deployment: z.string() }), await listings.follow(BUYER, id));
    clock.advance(60_000);
    await executor.tick(run.deployment);
    const log = await new StrategyLogService(new StrategyLogRepository(db), clock).read(BUYER, { run: run.deployment, limit: 100 });
    if (!log.ok) throw new Error("log");
    expect(log.value.steps.map((s) => s.kind)).toEqual(["fill", "decision"]);
    expect(JSON.stringify([log.value, await execution.deployment(BUYER, run.deployment)])).not.toContain("private");
  });
  it("MN-WF-2: shows the owner what each signal waits for, and a follower nothing of it", async () => {
    const source = `name = "Mine"
timeframe = "1h"
universe = ["SOL"]
def on_bar():
    if signal("private signal", close > close[1]) and not position.open:
        go_long(stop=1.5, target=3)
`;
    const { id, playbook } = await put({}, { source });
    value(Status, await listings.ask(BUYER, id, ""));
    await listings.answer(AUTHOR, id, { user: BUYER, allow: true });
    const theirs = value(z.object({ deployment: z.string() }), await listings.follow(BUYER, id));
    const [ref = "", version = "1"] = playbook.split("@");
    const own = value(z.object({ deployment: z.string() }), await execution.start(AUTHOR, { playbook: { id: ref, version: Number(version) }, mode: "paper" }));
    clock.advance(60_000);
    await executor.tick(theirs.deployment);
    await executor.tick(own.deployment);
    const Seen = z.object({ position: z.null(), waiting: z.array(z.object({ symbol: z.string(), signals: z.array(z.object({ name: z.string(), on: z.boolean().nullable(), parts: z.array(z.object({ left: z.string().nullable(), right: z.string().nullable() })) })) })) });
    expect(value(Seen, await execution.deployment(AUTHOR, own.deployment)).waiting).toMatchObject([{ symbol: "SOL", signals: [{ name: "private signal", on: false, parts: [{ left: "close", right: "close[1]" }] }] }]);
    expect(value(Seen, await execution.deployment(BUYER, theirs.deployment)).waiting).toEqual([]);
    const row = await db.prepare("SELECT state_json FROM deployments WHERE id = ?").bind(theirs.deployment).first();
    expect(JSON.stringify(row)).not.toContain("private");
  });
  it("MN-LB-2: runs on paper only, shows trades and not rules, and only once let in", async () => {
    const { id, playbook } = await put();
    const ref = { id: playbook.split("@")[0] ?? "", version: 1 };
    expect((await listings.follow(BUYER, id)).ok).toBe(false);
    expect(value(Status, await listings.ask(BUYER, id, "hi")).status).toBe("asked");
    expect((await listings.follow(BUYER, id)).ok).toBe(false);
    expect((await listings.answer(OTHER, id, { user: BUYER, allow: true })).ok).toBe(false);
    expect((await listings.mine(AUTHOR)).requests).toMatchObject([{ user: BUYER, note: "hi" }]);
    expect((await listings.answer(AUTHOR, id, { user: BUYER, allow: true })).ok).toBe(true);

    const run = value(z.object({ deployment: z.string(), mode: z.string() }), await listings.follow(BUYER, id));
    expect(run.mode).toBe("paper");
    clock.advance(60_000);
    await executor.tick(run.deployment);
    const seen = JSON.stringify(value(z.unknown(), await execution.deployment(BUYER, run.deployment)));
    expect(seen).toContain('"own":false');
    expect(seen).toContain('"kind":"opened"');
    expect(seen).not.toContain(String(SECRET_VALUE));

    // Every other way to the rules, or to a real order, stays shut.
    expect((await execution.get(BUYER, ref)).ok).toBe(false);
    expect((await execution.backtest(BUYER, { playbook: ref, program: "squire" })).ok).toBe(false);
    expect((await execution.start(BUYER, { playbook: ref, mode: "paper" })).ok).toBe(false);
    expect((await execution.start(BUYER, { playbook: ref, mode: "sandbox", connection: "conn_aaaaaaaaaa" })).ok).toBe(false);
    expect((await execution.startLive(BUYER, { playbook: ref, connection: "conn_aaaaaaaaaa", confirm: "TRADE LIVE" })).ok).toBe(false);
    for (const mode of ["sandbox", "live"]) expect(await new ExecutionRepository(db).playbooks.runnable(BUYER, ref.id, 1, mode)).toBeNull();
    expect((await listings.follow(OTHER, id)).ok).toBe(false);
  });

  it("MN-LB-3: opens on enough USDC and nothing less, whatever the chain shows", async () => {
    const { id } = await put({ price_usdc: 25, pay_to: PAY_TO });
    const first = value(Status, await listings.ask(BUYER, id, ""));
    expect(first.pay?.link).toContain(`solana:${PAY_TO}?amount=25&spl-token=${USDC_MINT}&reference=`);
    // Asking again must not swap the reference a payment may already carry.
    expect(value(Status, await listings.ask(BUYER, id, ""))).toEqual(first);
    await fc.assert(
      fc.asyncProperty(fc.array(fc.bigInt({ min: -(10n ** 18n), max: 24_999_999n }), { maxLength: 5 }), async (amounts) => {
        chain = amounts.map((received, i) => ({ signature: `short${String(i)}`, received }));
        expect(value(Status, await listings.check(BUYER, id)).status).toBe("paying");
      }),
      { numRuns: 30 },
    );
    chain = [{ signature: "good", received: 25_000_000n }];
    expect(value(Status, await listings.check(BUYER, id)).status).toBe("granted");
    expect((await listings.follow(BUYER, id)).ok).toBe(true);
  });

  it("MN-LB-3: one payment opens one access, even when two people check at once", async () => {
    const { id } = await put({ price_usdc: 25, pay_to: PAY_TO });
    await listings.ask(BUYER, id, "");
    await listings.ask(OTHER, id, "");
    chain = [{ signature: "good", received: 25_000_000n }];
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (s) => {
        await db.prepare("UPDATE listing_access SET status = 'paying', signature = NULL").run();
        const racing = new ListingService({ listings: new ListingRepository(db), execution: new ExecutionRepository(db), runner: execution, payments: { find: () => s.schedule(Promise.resolve(chain)) }, clock, random: () => seededRandom(1n), bytes: () => new Uint8Array(32) });
        const both = await s.waitFor(Promise.all([racing.check(BUYER, id), racing.check(OTHER, id)]));
        expect(both.map((r) => value(Status, r).status).sort()).toEqual(["granted", "paying"]);
      }),
      { numRuns: 20 },
    );
  });
});

describe("reading payments off the chain", () => {
  const REF = "ref1";
  const balance = (owner: string, mint: string, amount: string) => ({ mint, owner, uiTokenAmount: { amount } });
  const tx = (over: { err?: unknown; keys?: string[]; post?: unknown[] } = {}) => ({ meta: { err: over.err ?? null, preTokenBalances: [balance(PAY_TO, USDC_MINT, "5000000")], postTokenBalances: over.post ?? [balance(PAY_TO, USDC_MINT, "30000000")] }, transaction: { message: { accountKeys: (over.keys ?? [REF, PAY_TO]).map((pubkey) => ({ pubkey })) } } });
  const read = (result: unknown, err: unknown = null) =>
    newPaymentReader("https://rpc.test", (_u, init) => {
      const { method } = z.object({ method: z.string() }).parse(JSON.parse(init.body));
      expect(init.body).toContain("finalized");
      return Promise.resolve({ status: 200, json: () => Promise.resolve({ result: method === "getSignaturesForAddress" ? [{ signature: "s1", err }] : result }) });
    }).find(REF, PAY_TO);

  it("counts what the payee gained in USDC", async () => {
    expect(await read(tx())).toEqual([{ signature: "s1", received: 25_000_000n }]);
    expect(await read(tx({ post: [balance(PAY_TO, "other-mint", "99000000"), balance("someone", USDC_MINT, "99000000"), balance(PAY_TO, USDC_MINT, "5000000")] }))).toEqual([{ signature: "s1", received: 0n }]);
  });
  it("ignores failed transfers and ones that do not name the reference", async () => {
    expect(await read(tx({ err: { InstructionError: [] } }))).toEqual([]);
    expect(await read(tx(), { InstructionError: [] })).toEqual([]);
    expect(await read(tx({ keys: [PAY_TO] }))).toEqual([]);
    expect(await read(null)).toEqual([]);
  });
  it("writes a link a wallet can read", () => {
    const link = payLink({ payTo: PAY_TO, usdc: "25", reference: REF, label: "Steady & slow" });
    const q = new URLSearchParams(link.split("?")[1]);
    expect(q.get("message")).toBe("Steady & slow");
    expect(link).not.toContain("+");
  });
});
