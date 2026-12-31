import fc from "fast-check";
import { StrategyLogService } from "./strategy-log.js";
import { StrategyLogRepository } from "../repository/strategy-log.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeChain, FakeJupiter, MINT, signing, token } from "../../test/fake-jupiter.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { SOL_MINT, type WalletReader } from "../platform/jupiter.js";
import { decodeHunt, HuntInput, type Token, type TokenTrade } from "../core/hunt.js";
import { seededRandom } from "../core/random.js";
import { fixedClock } from "../platform/clock.js";
import { HuntRepository } from "../repository/hunts.js";
import { LIVE_CONFIRMATION } from "./execution.js";
import { HuntService, sol, TokenLists, type HuntDeps } from "./hunts.js";

const DAY = 86_400_000;
const T0 = 20_000 * DAY + 3_600_000;
const U = "usr_aaaaaaaaaa";
const OTHER = "usr_bbbbbbbbbb";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const HUNT = HuntInput.parse({ name: "h", filters: {}, entry: {}, exit: {}, guardrails: {} });
const View = z.object({ id: z.string(), status: z.string(), reason: z.string().nullable(), why: z.string(), cash_sol: z.string(), equity_sol: z.string(), realised_sol: z.string(), closed: z.number(), held: z.array(z.object({ mint: z.string(), priced: z.boolean() })), asks: z.array(z.object({ id: z.string(), kind: z.string() })), trades: z.array(z.object({ exit: z.string(), pnl_sol: z.string() })), points: z.array(z.unknown()), trial: z.object({ passed: z.boolean() }).nullable() });

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let feed: FakeJupiter;
let chain: FakeChain;
let told: { title: string; body: string; severity: string }[];
let seed = 1n;
beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(T0);
  feed = new FakeJupiter();
  chain = new FakeChain();
  told = [];
  feed.tokensNow = [fresh()];
  for (const u of [U, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});
const fresh = (over: Partial<Token> = {}): Token => token({ createdAt: clock.now() - 1_800_000, ...over });
const make = (over: Partial<HuntDeps> = {}): HuntService => new HuntService({ repo: new HuntRepository(db), feed, lists: new TokenLists(feed, clock), chain, wallets: null, clock, random: () => seededRandom(seed++), notify: { system: (_u, n) => (told.push(n), Promise.resolve("ntf_aaaaaaaaaa")) }, wake: () => undefined, ...over });
const value = <T extends z.ZodType>(schema: T, r: { ok: boolean; value?: unknown; error?: unknown }): z.output<T> => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return schema.parse(r.value);
};
const begin = async (s: HuntService, hunt = HUNT): Promise<string> => value(z.object({ hunt: z.string() }), await s.start(U, { hunt })).hunt;
const look = async (s: HuntService, id: string) => value(View, await s.get(U, id));
const step = async (s: HuntService, wait = 20_000): Promise<void> => {
  clock.advance(wait);
  await s.tickDue();
};
const priceTo = (usd: number, mint = MINT): void => {
  feed.tokensNow = feed.tokensNow.map((t) => (t.mint === mint ? { ...t, usd } : t));
};

describe("paper hunts", () => {
  it("huntFigures reports each hunt's bankroll and equity in lamports, only for its owner, without asking the feed", async () => {
    const s = make();
    const id = await begin(s);
    expect(await s.huntFigures(U)).toEqual([{ id, name: "h", mode: "paper", status: "active", createdAt: T0, starting: 5_000_000_000n, equity: 5_000_000_000n }]);
    expect(await s.huntFigures(OTHER)).toEqual([]);
    await step(s);
    const v = await look(s, id);
    const spy = vi.spyOn(feed, "tokens");
    const [f] = await s.huntFigures(U);
    expect(f?.starting).toBe(5_000_000_000n);
    expect(sol(f?.equity ?? 0n)).toBe(v.equity_sol);
    expect(f?.equity).toBeLessThan(5_000_000_000n);
    expect(spy).not.toHaveBeenCalled();
  });

  it("buy a match at the quote, sell it at the target, and keep the books", async () => {
    const s = make();
    const id = await begin(s);
    await step(s);
    // 0.1 SOL and 0.003 of costs.
    expect(await look(s, id)).toMatchObject({ cash_sol: "4.897", held: [{ mint: MINT, priced: true }], closed: 0 });
    priceTo(0.0016);
    await step(s);
    // 0.1 x 1.6, less 1% each way at the quote, 1% each way slipped, and 0.001 to sell.
    const v = await look(s, id);
    expect(v).toMatchObject({ held: [], closed: 1, trades: [{ exit: "target" }] });
    expect(Number(v.realised_sol)).toBeCloseTo(0.1 * 1.6 * 0.99 ** 4 - 0.001 - 0.103, 5);
    expect(Number(v.cash_sol)).toBeCloseTo(5 + Number(v.realised_sol), 5);
    // The same token is left alone afterwards.
    priceTo(0.001);
    await step(s);
    expect((await look(s, id)).held).toEqual([]);
  });

  // MN-PF-4
  it("does not buy what costs too much to sell back, or cannot be sold at all", async () => {
    const s = make();
    const id = await begin(s);
    feed.costBps = 400n;
    await step(s);
    expect((await look(s, id)).held).toEqual([]);
    feed.costBps = 100n;
    feed.dead.add(MINT);
    await step(s, 400_000);
    expect((await look(s, id)).held).toEqual([]);
    feed.dead.clear();
    await step(s, 400_000);
    expect((await look(s, id)).held).toHaveLength(1);
  });
  it("looks at the token again before paying: the list may be a minute old", async () => {
    const s = make();
    const id = await begin(s);
    vi.spyOn(feed, "tokens").mockResolvedValue([fresh({ buyShare5m: 10 })]);
    await step(s);
    expect((await look(s, id)).held).toEqual([]);
  });
  it("writes a token nobody will buy down to nothing after ten minutes", async () => {
    const s = make();
    const id = await begin(s);
    await step(s);
    feed.dead.add(MINT);
    priceTo(0.0005);
    await step(s);
    expect(await look(s, id)).toMatchObject({ held: [{ priced: false }], cash_sol: "4.897", equity_sol: "4.897" });
    for (let i = 0; i < 31; i += 1) await step(s);
    expect(await look(s, id)).toMatchObject({ held: [], trades: [{ exit: "no_price", pnl_sol: "-0.103" }] });
  });

  it("stops: sells, says so, and never trades again", async () => {
    const s = make();
    const id = await begin(s);
    await step(s);
    expect((await s.stop(OTHER, id)).ok).toBe(false);
    await s.stop(U, id);
    await step(s);
    expect(await look(s, id)).toMatchObject({ status: "stopped", reason: "Stopped by you.", held: [], trades: [{ exit: "requested" }] });
    const asked = feed.asked;
    await step(s);
    expect(feed.asked).toBe(asked);
    expect(await s.running()).toBe(false);
  });
  it("a stop that lands in the middle of a purchase wins", async () => {
    const s = make();
    const id = await begin(s);
    feed.midStep = () => s.stop(U, id);
    await step(s);
    expect((await look(s, id)).held).toEqual([]);
    await step(s);
    expect((await look(s, id)).status).toBe("stopped");
  });
  it("waits, and counts no trial time, while the feed is down", async () => {
    const s = make();
    const id = await begin(s);
    feed.down = true;
    await step(s);
    expect((await look(s, id)).why).toContain("not answering");
    expect(await ranMs(id)).toBe(0);
    feed.down = false;
    await step(s);
    expect(await ranMs(id)).toBe(20_000);
  });
  it("runs at most three at once, even when four start together", async () => {
    const s = make();
    const r = await Promise.all([1, 2, 3, 4].map(() => s.start(U, { hunt: HUNT })));
    expect(r.filter((x) => x.ok)).toHaveLength(3);
    expect(await s.list(OTHER)).toEqual([]);
  });
  it("previews what matches and what turned the rest away", async () => {
    feed.tokensNow = [fresh(), fresh({ mint: "b", holders: 1 }), fresh({ mint: "c", holders: 2 }), fresh({ mint: "d", createdAt: clock.now() })];
    expect(await make().preview(HUNT)).toMatchObject({ ok: true, value: { looked_at: 4, matched: 1, tokens: [{ mint: MINT }], turned_away: [{ filter: "age", tokens: 1 }, { filter: "holders", tokens: 2 }] } });
    feed.down = true;
    clock.advance(60_000);
    expect((await make().preview(HUNT)).ok).toBe(false);
  });
});
const row = async (id: string) => {
  const r = await new HuntRepository(db).get(U, id);
  if (r === null) throw new Error("row");
  return r;
};
const ranMs = async (id: string): Promise<number> => decodeHunt((await row(id)).stateJson).ranMs;

/** Money in and out of the trades table must explain the cash exactly. */
const balanced = async (id: string): Promise<void> => {
  const s = decodeHunt((await row(id)).stateJson);
  const trades = await new HuntRepository(db).trades(id, 1_000);
  const net = trades.reduce((sum, t) => sum + BigInt(t.proceeds) - BigInt(t.cost), 0n);
  expect(trades).toHaveLength(s.closed);
  expect(s.net).toBe(net);
  expect(s.cash).toBe(5_000_000_000n + net - s.held.reduce((sum, p) => sum + p.cost, 0n));
};

describe("MN-PF-5: one write a step", () => {
  it("a crash at any statement leaves the step undone, and the next one does it once", async () => {
    for (const after of [0, 1, 2]) {
      const s = make();
      const id = await begin(s);
      feed.tokensNow = [fresh()];
      await step(s);
      priceTo(0.0016);
      const before = await row(id);
      db.failNextBatchAfter(after);
      await step(s);
      // A sale is three statements at most; the last crash may land on the closing write after it.
      if (after < 2) expect((await row(id)).stateJson).toBe(before.stateJson);
      await balanced(id);
      await step(s);
      expect((await look(s, id)).trades).toHaveLength(1);
      await balanced(id);
      await s.stop(U, id);
      await step(s);
    }
  });
  it("two workers in any order never book a trade twice", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.boolean(), async (sch, selling) => {
        const a = make();
        const id = await begin(a);
        feed.tokensNow = [fresh()];
        if (selling) {
          await step(a);
          priceTo(0.0016);
        }
        const slow = { list: feed.list, swap: feed.swap, tokens: (m: readonly string[]) => sch.schedule(feed.tokens(m)), quote: (f: string, t: string, n: bigint) => sch.schedule(feed.quote(f, t, n)) };
        clock.advance(20_000);
        const both = Promise.all([make({ feed: slow }).tickDue(), make({ feed: slow }).tickDue()]);
        await sch.waitFor(both);
        const v = await look(a, id);
        expect(v.trades).toHaveLength(selling ? 1 : 0);
        expect(v.held).toHaveLength(selling ? 0 : 1);
        await balanced(id);
        await a.stop(U, id);
        await step(a);
      }),
      { numRuns: 40 },
    );
  });
});

// A second, simple version of the rules in plain numbers, from SPEC.md: three tokens that always
// match, their prices moved by hand.
interface Model {
  now: number;
  prices: Map<string, number>;
  held: Map<string, { entry: number; peak: number; since: number }>;
  left: Map<string, number>;
  exits: string[];
}
interface Real {
  s: HuntService;
  id: string;
}
const VOLUME: Readonly<Record<string, number>> = { a: 3, b: 2, c: 1 };
class Move implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly mint: string,
    readonly pct: number,
    readonly wait: number,
  ) {}
  check = (): boolean => true;
  async run(m: Model, r: Real): Promise<void> {
    m.now += this.wait;
    m.prices.set(this.mint, ((m.prices.get(this.mint) ?? 1) * this.pct) / 100);
    for (const [k, h] of m.held) h.peak = Math.max(h.peak, m.prices.get(k) ?? 0);
    for (let i = 0; i < 4; i += 1) {
      const sale = [...m.held].flatMap(([k, h]) => {
        const p = m.prices.get(k) ?? 0;
        const why = p <= h.entry * 0.8 ? "stop" : p >= h.entry * 1.5 ? "target" : p > h.entry && p <= h.peak * 0.85 ? "trailing" : m.now - h.since >= 3_600_000 ? "time" : null;
        return why === null ? [] : [{ k, why }];
      })[0];
      if (sale !== undefined) {
        m.held.delete(sale.k);
        m.left.set(sale.k, m.now);
        m.exits.push(`${sale.k} ${sale.why}`);
        continue;
      }
      const pick = ["a", "b", "c"].find((k) => !m.held.has(k) && m.now - (m.left.get(k) ?? -Infinity) >= 6 * 3_600_000);
      if (pick === undefined || m.held.size >= 2) break;
      const p = m.prices.get(pick) ?? 1;
      m.held.set(pick, { entry: p, peak: p, since: m.now });
      m.left.set(pick, m.now);
    }
    feed.tokensNow = [...m.prices].map(([k, usd]) => fresh({ mint: k, usd, volume5m: VOLUME[k] ?? 0 }));
    await step(r.s, this.wait);
    const real = decodeHunt((await row(r.id)).stateJson);
    expect(real.held.map((h) => h.mint).sort((x, y) => x.localeCompare(y))).toEqual([...m.held.keys()].sort((x, y) => x.localeCompare(y)));
    expect((await new HuntRepository(db).trades(r.id, 1_000)).map((t) => `${t.mint} ${t.exit}`).reverse()).toEqual(m.exits);
    await balanced(r.id);
  }
  toString = (): string => `${this.mint} x${String(this.pct)}% +${String(this.wait / 60_000)}m`;
}
describe("reference model", () => {
  it("agrees on what is held and why each trade ended", async () => {
    // Prices are powers of a few round factors, so neither side sits on a rounding edge.
    const cmd = fc.tuple(fc.constantFrom("a", "b", "c"), fc.constantFrom(70, 90, 97, 103, 112, 160), fc.constantFrom(60_000, 240_000, 3_700_000)).map(([m, p, w]) => new Move(m, p, w));
    await fc.assert(
      fc.asyncProperty(fc.commands([cmd], { maxCommands: 40 }), async (cs) => {
        const hunt = HuntInput.parse({ name: "m", filters: {}, entry: {}, exit: {}, guardrails: { max_open: 2, max_trades_per_day: 200, max_losses_in_row: 20, daily_loss_sol: 5, total_loss_sol: 5 } });
        const s = make();
        const id = await begin(s, hunt);
        await fc.asyncModelRun(() => ({ model: { now: clock.now(), prices: new Map([["a", 1], ["b", 1], ["c", 1]]), held: new Map(), left: new Map(), exits: [] }, real: { s, id } }), cs);
        await s.stop(U, id);
        await step(s);
      }),
      { numRuns: 60 },
    );
  });
});

describe("live hunts", () => {
  const passed = async (s: HuntService, id: string): Promise<void> => {
    const r = await row(id);
    const state = { ...decodeHunt(r.stateJson), ranMs: 12 * 3_600_000, closed: 10, net: 1n };
    await db.prepare("UPDATE hunts SET state_json = ? WHERE id = ?").bind(JSON.stringify(state, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)), id).run();
    await s.stop(U, id);
    await s.tickDue();
  };
  const goLive = async (s: HuntService, wallet = WALLET): Promise<string> => {
    const trial = await begin(s);
    await passed(s, trial);
    return value(z.object({ hunt: z.string() }), await s.startLive(U, { trial, wallet, confirm: LIVE_CONFIRMATION })).hunt;
  };
  const firstAsk = async (s: HuntService, id: string) => {
    const a = (await look(s, id)).asks[0];
    if (a === undefined) throw new Error("no ask");
    return a;
  };

  // MN-PF-3
  it("start only from a passed trial, with the typed words, on a server that allows it", async () => {
    const s = make();
    const trial = await begin(s);
    const go = (confirm = LIVE_CONFIRMATION, svc = s, user = U) => svc.startLive(user, { trial, wallet: WALLET, confirm });
    expect(await go()).toMatchObject({ ok: false, error: { path: "trial" } });
    await passed(s, trial);
    expect(await go("yes")).toMatchObject({ ok: false, error: { path: "confirm" } });
    expect((await go(LIVE_CONFIRMATION, make({ chain: null }))).ok).toBe(false);
    expect((await go(LIVE_CONFIRMATION, s, OTHER)).ok).toBe(false);
    const live = value(z.object({ hunt: z.string() }), await go()).hunt;
    expect((await row(live)).specJson).toBe((await row(trial)).specJson);
    expect((await s.startLive(U, { trial: live, wallet: WALLET, confirm: LIVE_CONFIRMATION })).ok).toBe(false);
  });

  it("ask, and book only what the chain shows, once", async () => {
    const s = make();
    const id = await goLive(s);
    await step(s);
    const a = await firstAsk(s, id);
    expect(a.kind).toBe("buy");
    expect(await look(s, id)).toMatchObject({ held: [], cash_sol: "5.00" });
    expect(told.at(-1)).toMatchObject({ severity: "urgent", title: "h: sign to buy CAT" });
    expect(await s.build(U, id, a.id)).toMatchObject({ ok: true, value: { transaction: "unsigned", wallet: WALLET } });
    expect((await s.build(OTHER, id, a.id)).ok).toBe(false);
    const sig = "5".repeat(88);
    expect(await s.confirm(U, id, a.id, sig)).toMatchObject({ ok: true, value: { booked: false, waiting: true } });
    const good = { failed: false, at: clock.now(), lamports: -101_000_000n, tokens: 9_000n };
    for (const bad of [{ ...good, failed: true }, { ...good, at: clock.now() - 60_000 }, { ...good, tokens: 0n }]) {
      chain.seen.set(sig, bad);
      expect((await s.confirm(U, id, a.id, sig)).ok).toBe(false);
    }
    chain.seen.set(sig, good);
    // Sent twice at once: one is booked.
    const both = await Promise.all([s.confirm(U, id, a.id, sig), s.confirm(U, id, a.id, sig)]);
    expect(both.filter((r) => r.ok && z.object({ booked: z.boolean() }).parse(r.value).booked)).toHaveLength(1);
    expect(await look(s, id)).toMatchObject({ cash_sol: "4.899", held: [{ mint: MINT }], asks: [] });
    // The stop asks for a sale and sells nothing by itself; the same signature cannot answer it.
    priceTo(0.0005);
    await step(s);
    const sale = await firstAsk(s, id);
    expect(sale.kind).toBe("sell");
    expect((await look(s, id)).held).toHaveLength(1);
    expect((await s.confirm(U, id, sale.id, sig)).ok).toBe(false);
    chain.seen.set("6".repeat(88), { failed: false, at: clock.now(), lamports: 50_000_000n, tokens: -9_000n });
    expect(await s.confirm(U, id, sale.id, "6".repeat(88))).toMatchObject({ ok: true, value: { booked: true } });
    expect(await look(s, id)).toMatchObject({ cash_sol: "4.949", held: [], trades: [{ exit: "stop", pnl_sol: "-0.051" }] });
  });
  it("MN-PV-5: passes on only the signed swap of the hunt's own wallet, and says when Solana did not take it", async () => {
    const [mine, other] = [await signing(), await signing()];
    const s = make();
    const id = await goLive(s, mine.wallet);
    await step(s);
    const a = await firstAsk(s, id);
    const good = await mine.sign();
    for (const bad of [await other.sign(), await mine.sign((b) => void (b[200] = (b[200] ?? 0) ^ 1)), "x"]) expect(await s.relay(U, id, a.id, bad)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect((await s.relay(OTHER, id, a.id, good)).ok).toBe(false);
    expect(chain.relayed).toEqual([]);
    const sent = await s.relay(U, id, a.id, good);
    expect(sent).toMatchObject({ ok: true });
    expect(chain.relayed).toEqual([good]);
    // Sending books nothing: the chain does.
    expect(await look(s, id)).toMatchObject({ held: [], cash_sol: "5.00" });
    chain.takes = false;
    expect(await s.relay(U, id, a.id, good)).toMatchObject({ ok: false, error: { code: "conflict", message: "Solana did not take the trade, and nothing was spent" } });
    chain.takes = new Error("down");
    expect((await s.relay(U, id, a.id, good)).ok).toBe(false);
    // Already on the chain: nothing is sent again.
    const { signature } = value(z.object({ signature: z.string() }), sent);
    chain.seen.set(signature, { failed: false, at: clock.now(), lamports: -101_000_000n, tokens: 9_000n });
    const before = chain.relayed.length;
    expect(await s.relay(U, id, a.id, good)).toMatchObject({ ok: true, value: { signature } });
    expect(chain.relayed.length).toBe(before);
    expect(await s.confirm(U, id, a.id, signature)).toMatchObject({ ok: true, value: { booked: true } });
  });
  it("does not pass on a purchase whose time ran out", async () => {
    const mine = await signing();
    const s = make();
    const id = await goLive(s, mine.wallet);
    await step(s);
    const a = await firstAsk(s, id);
    clock.advance(90_000);
    expect(await s.relay(U, id, a.id, await mine.sign())).toMatchObject({ ok: false, error: { message: "this request ran out" } });
    expect(chain.relayed).toEqual([]);
  });
  it("MN-PF-8: a trial that takes another launchpad never goes live, even when it passed", async () => {
    const s = make();
    const trial = await begin(s, { ...HUNT, filters: { ...HUNT.filters, launchpads: ["pump.fun", "letsbonk.fun"] } });
    await passed(s, trial);
    expect(await s.startLive(U, { trial, wallet: WALLET, confirm: LIVE_CONFIRMATION })).toMatchObject({ ok: false, error: { code: "conflict", path: "trial" } });
    expect(await s.get(U, trial)).toMatchObject({ ok: true, value: { live_open: false, trial: { passed: true } } });
  });
  const FILE = 'name = "File"\nvenue = "pumpfun"\nstop = param(20, min=3, max=90)\ndef on_token():\n    if position.open:\n        if buy_share < 40:\n            go_flat()\n        return\n    if signal("held widely", holders > 100):\n        buy(stop=stop, target=900)\n';
  it("a strategy file runs on paper, says why it bought, and sells when it asks to", async () => {
    const s = make();
    const id = value(z.object({ hunt: z.string() }), await s.start(U, { source: FILE, params: { stop: 30 } })).hunt;
    await step(s);
    const Held = z.object({ held: z.array(z.object({ because: z.array(z.string()) })), file: z.object({ source: z.string(), params: z.record(z.string(), z.number()), older: z.boolean() }) });
    expect(value(Held, await s.get(U, id))).toEqual({ held: [{ because: ["held widely"] }], file: { source: FILE, params: { stop: 30 }, older: false } });
    // Down 25%: past the file's 20, inside the 30 that was passed.
    priceTo(0.00075);
    await step(s);
    expect((await look(s, id)).held).toHaveLength(1);
    feed.tokensNow = feed.tokensNow.map((t) => ({ ...t, buyShare5m: 39 }));
    await step(s);
    expect(await look(s, id)).toMatchObject({ held: [], trades: [{ exit: "signal" }] });
    const log = await new StrategyLogService(new StrategyLogRepository(db), clock).read(U, { run: id, limit: 50 });
    if (!log.ok) throw new Error("log");
    expect(log.value.steps.map((k) => `${k.kind}: ${k.name}`).reverse()).toEqual(["signal: held widely", "decision: buy", "fill: opened", "fill: closed"]);
    expect(new Set(log.value.steps.map((k) => k.thread)).size).toBe(1);
    expect(log.value.signals).toMatchObject([{ name: "held widely", seen: 1, trades: 1, wins: 0 }]);
  });
  it("MN-PF-3: goes live as the same file, and a signed purchase keeps the file's own stop", async () => {
    const s = make();
    const trial = value(z.object({ hunt: z.string() }), await s.start(U, { source: FILE, params: { stop: 60 } })).hunt;
    await passed(s, trial);
    const id = value(z.object({ hunt: z.string() }), await s.startLive(U, { trial, wallet: WALLET, confirm: LIVE_CONFIRMATION })).hunt;
    expect((await row(id)).specJson).toBe((await row(trial)).specJson);
    await step(s);
    const a = await firstAsk(s, id);
    chain.seen.set("8".repeat(88), { failed: false, at: clock.now(), lamports: -101_000_000n, tokens: 9_000n });
    expect(await s.confirm(U, id, a.id, "8".repeat(88))).toMatchObject({ ok: true, value: { booked: true } });
    // Half gone: past every default stop, inside this file's.
    priceTo(0.0005);
    await step(s);
    expect((await look(s, id)).asks).toEqual([]);
    priceTo(0.00039);
    await step(s);
    expect((await firstAsk(s, id)).kind).toBe("sell");
  });
  it("refuses a file that cannot be read, naming the line, and a file sent with filters", async () => {
    const s = make();
    expect(await s.start(U, { source: FILE.replace("holders", "holder") })).toMatchObject({ ok: false, error: { code: "invalid_input", path: "source", message: "line 9: `holder` is not set anywhere" } });
    expect(await s.start(U, { source: FILE, hunt: HUNT })).toMatchObject({ ok: false, error: { path: "hunt" } });
    expect(await s.previewInput({ hunt: { ...HUNT, name: "" } })).toMatchObject({ ok: false, error: { path: "hunt.name" } });
    expect(await s.previewInput({ source: FILE })).toMatchObject({ ok: true, value: { matched: 1, signals: [{ name: "held widely", tokens: 1 }], tokens: [{ because: ["held widely"] }] } });
  });
  it("one purchase cannot answer two hunts", async () => {
    const s = make();
    const [one, two] = [await goLive(s), await goLive(s)];
    await step(s);
    const [a, b] = [await firstAsk(s, one), await firstAsk(s, two)];
    const sig = "7".repeat(88);
    chain.seen.set(sig, { failed: false, at: clock.now(), lamports: -101_000_000n, tokens: 9_000n });
    expect(await s.confirm(U, one, a.id, sig)).toMatchObject({ ok: true, value: { booked: true } });
    expect(await s.confirm(U, two, b.id, sig)).toMatchObject({ ok: false, error: { code: "conflict", message: "that transaction is already booked" } });
    expect(await look(s, two)).toMatchObject({ held: [], cash_sol: "5.00" });
  });

  it("a request can be refused, and one to buy runs out", async () => {
    const s = make();
    const id = await goLive(s);
    await step(s);
    const a = await firstAsk(s, id);
    clock.advance(90_000);
    expect((await s.build(U, id, a.id)).ok).toBe(false);
    expect((await s.decline(U, id, a.id)).ok).toBe(true);
    expect((await s.decline(U, id, a.id)).ok).toBe(false);
    expect((await look(s, id)).asks).toEqual([]);
  });
  it("MN-PF-7: a purchase that lands after its deadline, or after stop, is still booked and then watched", async () => {
    const s = make();
    const id = await goLive(s);
    await step(s);
    const a = await firstAsk(s, id);
    expect((await s.build(U, id, a.id)).ok).toBe(true);
    clock.advance(90_000);
    await s.stop(U, id);
    await step(s);
    expect((await look(s, id)).status).toBe("stopping");
    const sig = "7".repeat(88);
    chain.seen.set(sig, { failed: false, at: clock.now(), lamports: -101_000_000n, tokens: 9_000n });
    expect(await s.confirm(U, id, a.id, sig)).toMatchObject({ ok: true, value: { booked: true } });
    await step(s);
    expect((await firstAsk(s, id)).kind).toBe("sell");
  });
  it("MN-PF-4: refuses to build a purchase that has become too dear to undo", async () => {
    const s = make();
    const id = await goLive(s);
    await step(s);
    const a = await firstAsk(s, id);
    feed.costBps = 400n;
    expect(await s.build(U, id, a.id)).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(feed.swaps).toEqual([]);
  });
});

it("writes SOL plainly", () => {
  expect([0n, 1_000_000_000n, -103_000_000n, 1_234_567_899n, 5n].map(sol)).toEqual(["0.00", "1.00", "-0.103", "1.234567", "0.000000"]);
});

describe("copying a wallet's tokens", () => {
  const THEM = "9".repeat(40);
  type Read = Awaited<ReturnType<WalletReader["trades"]>>;
  let reads: (Read | Error)[];
  let afters: (string | null)[];
  const wallets: WalletReader = { trades: (_w, after) => (afters.push(after), ((r) => (r instanceof Error ? Promise.reject(r) : Promise.resolve(r)))(reads.shift() ?? { trades: [], missed: false, newest: null })) };
  // The fake pays 0.1 SOL's worth at the token's price; the wallet paid the same rate.
  const rate = async (): Promise<{ paid: bigint; got: bigint }> => ({ paid: 100_000_000n, got: (await feed.quote(SOL_MINT, MINT, 100_000_000n)).out });
  const bought = async (over: Partial<TokenTrade> = {}): Promise<Read> => {
    const r = await rate();
    return { trades: [{ mint: MINT, at: clock.now(), before: 0n, after: r.got, paid: r.paid, ...over }], missed: false, newest: "s2" };
  };
  const start = async (s: HuntService, over: object = {}): Promise<string> => value(z.object({ hunt: z.string() }), await s.launchCopy(U, HuntInput.parse({ ...HUNT, exit: { ...HUNT.exit, max_hold_min: 1_000 }, follow: { wallet: THEM, max_delay_s: 60, max_gap_pct: 5, ...over } }))).hunt;
  const first: Read = { trades: [], missed: false, newest: "s1" };
  beforeEach(() => {
    reads = [first];
    afters = [];
  });
  const held = async (s: HuntService, id: string) => (await look(s, id)).held.map((h) => h.mint);

  it("buys only what the wallet has just bought, and sells when it sells half", async () => {
    const s = make({ wallets });
    const id = await start(s);
    await step(s);
    // A token that matches every filter is left alone: the wallet has not bought it.
    expect(await held(s, id)).toEqual([]);
    reads = [await bought()];
    await step(s, 10_000);
    expect(await held(s, id)).toEqual([MINT]);
    expect(afters).toEqual([null, "s1"]);
    reads = [{ trades: [{ mint: MINT, at: clock.now(), before: 100n, after: 51n, paid: -5n }], missed: false, newest: "s3" }];
    await step(s, 10_000);
    expect(await held(s, id)).toEqual([MINT]);
    reads = [{ trades: [{ mint: MINT, at: clock.now(), before: 100n, after: 50n, paid: -5n }], missed: false, newest: "s4" }];
    await step(s, 10_000);
    expect((await look(s, id)).trades.map((t) => t.exit)).toEqual(["signal"]);
  });
  it("never copies what the wallet did before the copy began", async () => {
    const s = make({ wallets });
    const id = await start(s);
    reads = [{ ...(await bought()), newest: "s1" }];
    await step(s);
    await step(s, 10_000);
    expect(await held(s, id)).toEqual([]);
  });
  it("MN-WL-5: leaves a trade that is too old, too far in price, topped up, or already sold", async () => {
    const { paid, got } = await rate();
    // The copy's own 1% slippage counts: it pays 1/0.99 of the rate, so with 5% allowed the wallet's
    // price may be as low as 1/(0.99 x 1.05) = 0.96201 of it, and as high as 1/(0.99 x 0.95) = 1.06326.
    const cases: [Partial<TokenTrade>, number][] = [
      [{}, 1],
      [{ paid: (paid * 9_621n) / 10_000n }, 1],
      [{ paid: (paid * 9_619n) / 10_000n }, 0],
      [{ paid: (paid * 10_632n) / 10_000n }, 1],
      [{ paid: (paid * 10_634n) / 10_000n }, 0],
      [{ paid: null }, 0],
      [{ paid: 0n }, 0],
      [{ before: 1n }, 0],
      [{ at: T0 - 100_000 }, 0],
      [{ at: T0 + 900_000 }, 0],
    ];
    for (const [over, want] of cases) {
      db.close();
      db = sqliteDb();
      await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(U).run();
      const s = make({ wallets });
      reads = [first];
      const id = await start(s);
      await step(s);
      const b = await bought(over);
      reads = [{ ...b, trades: b.trades.map((t) => ({ ...t, after: t.after === 0n ? 0n : got })) }];
      await step(s, 10_000);
      expect(await held(s, id), JSON.stringify(Object.keys(over))).toHaveLength(want);
    }
    const s = make({ wallets });
    reads = [first];
    const id = await start(s);
    await step(s);
    const b = await bought();
    reads = [{ ...b, trades: [...b.trades, { mint: MINT, at: clock.now(), before: got, after: 0n, paid: -1n }] }];
    await step(s, 10_000);
    expect(await held(s, id)).toEqual([]);
  });
  it("MN-WL-5: counts the time its own quotes take towards the delay", async () => {
    const waits = { list: feed.list.bind(feed), swap: feed.swap.bind(feed), tokens: feed.tokens.bind(feed), quote: async (...a: Parameters<FakeJupiter["quote"]>) => (clock.advance(31_000), feed.quote(...a)) };
    const s = make({ wallets, feed: waits });
    const id = await start(s);
    await step(s);
    const b = await bought();
    reads = [b];
    await step(s, 10_000);
    expect(await held(s, id)).toEqual([]);
  });
  it("keeps its own stop when the wallet cannot be read, and lets go when trades were missed", async () => {
    const s = make({ wallets });
    const id = await start(s);
    await step(s);
    reads = [await bought()];
    await step(s, 10_000);
    reads = [new Error("down"), new Error("down")];
    await step(s, 20_000);
    expect(await held(s, id)).toEqual([MINT]);
    const log = z.array(z.object({ name: z.string() })).parse((await db.prepare("SELECT name FROM strategy_log WHERE run_id = ? AND kind = 'note'").bind(id).all()).results);
    expect(log.map((l) => l.name)).toEqual(["wallet not read"]);
    reads = [{ trades: [], missed: true, newest: "s9" }];
    await step(s, 20_000);
    expect(await held(s, id)).toEqual([]);
  });
  it("MN-WL-4: can never go live, and says so when wallets cannot be read here", async () => {
    const s = make({ wallets });
    const id = await start(s);
    await db.prepare("UPDATE hunts SET state_json = json_set(state_json, '$.ranMs', 999999999, '$.closed', 99, '$.net', '5') WHERE id = ?").bind(id).run();
    expect(await s.startLive(U, { trial: id, wallet: THEM, confirm: LIVE_CONFIRMATION })).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await s.get(U, id)).toMatchObject({ ok: true, value: { mode: "paper", live_open: false, trial: null } });
    expect(await make().launchCopy(U, HuntInput.parse({ ...HUNT, follow: { wallet: THEM } }))).toMatchObject({ ok: false, error: { code: "conflict", path: "wallet" } });
  });
});
