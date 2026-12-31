import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { notional } from "../model/fixed.js";
import { runBacktest, type Market } from "./backtest.js";
import type { BookView } from "./book.js";
import { decide, NEW_MEMORY, opened, type MarketView, type Memory, type Resting, type Step, type StepInput } from "./decide.js";
import { decodeState, encodeState, newState } from "./exec-state.js";
import { defaultPolicy, feeOn, type AccountView, type Policy, type ProgramRules } from "./guardrails.js";
import { parseFile, untested, usesOf, type Candle, type ScriptPlaybook } from "./playbook.js";
import { readScript } from "./script/script.js";
import type { LogStep } from "../model/steps.js";

// SPEC.md "Limit entries and the order-book check".

const E8 = 100_000_000n;
const USD = 1_000_000n;
const HOUR = 3_600_000;
const T0 = 20_000 * 86_400_000;
const RULES: ProgramRules = { id: "phoenix", name: "Phoenix", accountSize: 5_000n * USD, fee: 0n, dailyLossBps: 1_000, maxDrawdownBps: 3_000, profitTargetBps: 1_000_000, minTradingDays: 0, bestDayMaxBps: null, profitSplitBps: 10_000 };
/** Loose enough that no guardrail joins in. */
const POLICY: Policy = { ...defaultPolicy(RULES), max_trades_per_day: 50, max_losses_in_row: 20, daily_profit_cap_bps: null };
const flat: AccountView = { starting: 5_000n * USD, startOfDay: 5_000n * USD, balance: 5_000n * USD, equity: 5_000n * USD, status: "active", dailyLocked: false, positions: [] };

const source = (body: string, universe = '["SOL"]'): string => `name = "L"\nuniverse = ${universe}\ntimeframe = "1h"\ncooldown = 0\nrisk_per_trade = 0.1\n\ndef on_bar():\n${body.split("\n").map((l) => `    ${l}`).join("\n")}\n`;
const strategy = (body: string, universe?: string): ScriptPlaybook => {
  const r = parseFile({ source: source(body, universe) });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.playbook;
};
const issue = (body: string): string => {
  const r = readScript(source(body));
  return r.ok ? "accepted" : r.issue.message;
};
const bar = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open: BigInt(Math.round(open * 1e8)), high: BigInt(Math.round(high * 1e8)), low: BigInt(Math.round(low * 1e8)), close: BigInt(Math.round(close * 1e8)) });
const bars = (rows: readonly (readonly [number, number, number, number])[]): Candle[] => rows.map((r, i) => bar(T0 + i * HOUR, ...r));
const run = (p: ScriptPlaybook, candles: readonly Candle[], more: Partial<Parameters<typeof runBacktest>[0]> = {}) => runBacktest({ playbook: p, rules: RULES, policy: POLICY, markets: [{ symbol: "SOL", maxLeverage: 20, candles }], ...more });

const has = (text: string): unknown => expect.stringContaining(text);

describe("asking for a limit", () => {
  const ask = (body: string) => {
    const s = decide(input(strategy(body), [view(100)]));
    return s.memory.resting ?? s.action;
  };
  it("reads the limit, how long it waits and the book, and nothing when they are left out", () => {
    expect(ask("go_long(stop=1, limit=0.5, wait=4, book=0.2)")).toMatchObject({ price: 9_950_000_000n, plan: { limit: { bps: 50, bars: 4 }, book: 0.2 } });
    expect(ask("go_short(stop=1, limit=0.5)")).toMatchObject({ price: 10_050_000_000n, plan: { limit: { bps: 50, bars: 1 } } });
    const plain = decide(input(strategy("go_long(stop=1)"), [view(100)]));
    expect(plain.memory.asked).toEqual({ symbol: "SOL", side: "long", stopBps: 100, takeBps: null, holdBars: null, trailBps: null, sizePct: 100 });
    expect(Object.keys(plain.memory.asked ?? {})).not.toContain("limit");
    // A limit of 0, or under half a basis point, is a market order.
    for (const l of ["0", "0.004"]) expect(ask(`go_long(stop=1, limit=${l}, wait=3)`)).toMatchObject({ kind: "open" });
    expect(ask("go_long(stop=1, limit=0 if close > 99 else 1)")).toMatchObject({ kind: "open" });
    expect(ask("go_long(stop=1, limit=0 if close > 101 else 1)")).toMatchObject({ price: 9_900_000_000n });
  });
  it("says what is wrong with one", () => {
    expect(issue("go_long(stop=1, wait=3)")).toMatch(/give it a limit too/);
    expect(issue("go_long(stop=1, limit=-0.1)")).toBe("asked for a limit of -0.10%: it must be from 0% to 10%.");
    expect(issue("go_long(stop=1, limit=10.1)")).toMatch(/from 0% to 10%/);
    for (const w of ["0", "101", "1.5"]) expect(issue(`go_long(stop=1, limit=1, wait=${w})`)).toMatch(/whole number from 1 to 100/);
    for (const k of ["-0.1", "0.91"]) expect(issue(`go_long(stop=1, book=${k})`)).toMatch(/from 0 to 0.9/);
    expect([issue("go_long(stop=1, limit=10, wait=100, book=0.9)"), issue("go_long(stop=1, limit=0, wait=1, book=0)")]).toEqual(["accepted", "accepted"]);
    // Found only once a bar is read: no trade, and the reason.
    expect(ask("go_long(stop=1, limit=close)")).toMatchObject({ kind: "hold", why: has("limit of 100.00%") });
    expect(ask("go_long(stop=1, limit=1, wait=close / 7)")).toMatchObject({ kind: "hold" });
    expect(ask("go_long(stop=1, book=close)")).toMatchObject({ kind: "hold" });
  });
  it("knows what a file uses", () => {
    expect(usesOf(strategy("go_long(stop=1)"))).toMatchObject({ limit: false, book: false });
    expect(usesOf(strategy("go_long(stop=1, limit=1)"))).toMatchObject({ limit: true, book: false });
    expect(usesOf(strategy("if close > 1:\n    go_long(stop=1)\nelse:\n    go_short(stop=1, book=0)"))).toEqual({ limit: false, book: true, facts: false, volume: false });
    expect(untested(strategy("go_long(stop=1, limit=1)"))).toEqual({});
    expect(untested(strategy("go_long(stop=1, book=0)")).not_tested).toMatch(/not part of this test/);
  });
});

const view = (price: number, over: Partial<MarketView> = {}): MarketView => ({ symbol: "SOL", maxLeverage: 20, tradable: true, closed: [bar(T0, price, price, price, price)], price: BigInt(Math.round(price * 1e8)), ...over });
function input(playbook: ScriptPlaybook, markets: MarketView[], over: Partial<StepInput> = {}): StepInput {
  return { playbook, rules: RULES, policy: POLICY, markets, account: flat, memory: NEW_MEMORY, now: T0 + HOUR, ...over };
}

describe("a limit order in a test", () => {
  const once = "if close[1] == close or position.open:\n    return\ngo_long(stop=2, target=3, limit=1, wait=2)";
  // The second bar's close, 101, asks for 99.99.
  const lead = [[100, 100, 100, 100], [100, 101, 100, 101]] as const;
  it("MN-LO-1: fills at its limit once price trades past it, and not on a touch", () => {
    const touch = run(strategy(once), bars([...lead, [101, 101, 99.99, 101], [101, 101, 101, 101]]));
    expect(touch.trades).toEqual([]);
    const past = run(strategy(once), bars([...lead, [101, 101, 99.98, 101], [101, 101, 101, 101], [101, 104, 101, 101]]));
    expect(past.trades).toHaveLength(1);
    // Exactly the limit: nothing is added for slippage. The target is 3% above that.
    expect(past.trades[0]).toMatchObject({ entry: 9_999_000_000n, openedAt: T0 + 2 * HOUR, closedAt: T0 + 4 * HOUR, reason: "take_profit" });
  });
  it("MN-LO-1: never fills after its last bar", () => {
    const quiet = [101, 101, 101, 101] as const;
    const drop = [101, 101, 99, 101] as const;
    const at = (n: number) => run(strategy(once), bars([...lead, ...Array.from({ length: n }, () => quiet), drop, quiet])).trades.length;
    expect([at(0), at(1), at(2)]).toEqual([1, 1, 0]);
  });
  it("MN-LO-2: on the bar it fills, the stop counts and the target does not", () => {
    const both = run(strategy(once), bars([...lead, [101, 110, 97, 101], [101, 101, 101, 101]]));
    expect(both.trades[0]).toMatchObject({ reason: "stop_loss", openedAt: T0 + 2 * HOUR, closedAt: T0 + 2 * HOUR });
    const high = run(strategy(once), bars([...lead, [101, 110, 99, 101], [101, 101, 101, 101], [101, 101, 101, 101]]));
    expect(high.trades[0]).toMatchObject({ reason: "requested" });
  });
  it("fills at its limit when the market opens past it, and at the open when that is past the stop too", () => {
    const gap = run(strategy(once), bars([...lead, [99, 99.5, 99, 99.5], [99.5, 99.5, 99.5, 99.5]]));
    expect(gap.trades[0]?.entry).toBe(9_999_000_000n);
    const crash = run(strategy(once), bars([...lead, [90, 91, 90, 91], [91, 91, 91, 91]]));
    expect(crash.trades[0]).toMatchObject({ entry: 9_999_000_000n, reason: "stop_loss", exit: 8_995_500_000n });
  });
  it("is taken back when the file calls go_flat or asks for the other side", () => {
    const flatten = strategy("if position.open:\n    return\nif close > 100.5:\n    go_long(stop=2, limit=1, wait=9)\nelif close < 100.2:\n    go_flat()");
    const tail = [[100.4, 100.4, 99, 100.4], [100.4, 100.4, 100.4, 100.4]] as const;
    expect(run(flatten, bars([...lead, [101, 101, 100.3, 100.3], ...tail])).trades).toHaveLength(1);
    expect(run(flatten, bars([...lead, [101, 101, 100.1, 100.1], ...tail])).trades).toHaveLength(0);
    const turn = strategy("if position.open:\n    return\nif close > 100.5:\n    go_long(stop=2, limit=1, wait=9)\nelse:\n    go_short(stop=2, limit=1, wait=9)");
    // Turned round at 100.1, so the short rests at 101.101 from the next bar.
    const r = run(turn, bars([[100, 101, 100, 101], [101, 101, 100.1, 100.1], [100.1, 101.2, 98, 100.1]]));
    expect(r.trades.map((t) => [t.side, t.entry])).toEqual([["short", 10_110_100_000n]]);
  });
  it("MN-LO-1: fills on its own market's price, never on another's", () => {
    const eth = 'if symbol == "SOL" or close[1] == close or position.open:\n    return\ngo_long(stop=2, target=3, limit=1, wait=2)';
    const two = strategy(eth, '["SOL", "ETH"]');
    // SOL trades at a tenth of the price, far past ETH's limit, on every bar.
    const sol: Market = { symbol: "SOL", maxLeverage: 20, candles: bars(Array.from({ length: 5 }, () => [10, 10, 10, 10] as const)) };
    const of = (low: number) => run(two, [], { markets: [sol, { symbol: "ETH", maxLeverage: 20, candles: bars([...lead, [101, 101, low, 101], [101, 101, 101, 101], [101, 104, 101, 101]]) }] }).trades;
    expect(of(100)).toEqual([]);
    expect(of(99.98)).toMatchObject([{ symbol: "ETH", entry: 9_999_000_000n, closedAt: T0 + 4 * HOUR, reason: "take_profit" }]);
    // The same, look by look.
    const views = (sol: number, price: number) => [view(sol), view(price, { symbol: "ETH", closed: bars(lead) })];
    const m = decide(input(two, views(10, 101), { now: T0 + 2 * HOUR })).memory;
    expect(m.resting).toMatchObject({ price: 9_999_000_000n, plan: { symbol: "ETH" } });
    expect(decide(input(two, views(10, 101), { memory: m, now: T0 + 2 * HOUR })).action.kind).toBe("hold");
    expect(decide(input(two, views(10, 99), { memory: m, now: T0 + 2 * HOUR })).action).toMatchObject({ kind: "open", symbol: "ETH", limit: 9_999_000_000n });
  });
  it("says in the log and in the reason what was placed and where it filled", () => {
    for (const [body, price, word] of [["go_long(stop=2, limit=1)", 99, "buy"], ["go_short(stop=2, limit=1)", 101, "sell"]] as const) {
      const s = decide(input(strategy(body), [view(100)], { log: true }));
      const said = `A limit order to ${word} SOL waits at ${String(price)}`;
      expect(s.action).toEqual({ kind: "hold", why: `${said}, for up to 1 bars.` });
      expect(s.log.find((l) => l.name === "limit placed")?.values).toEqual({ limit: price, size: Number(s.memory.resting?.size ?? 0n) / 1e6 });
      expect(decide(input(strategy(body), [view(100)], { memory: s.memory })).action).toEqual({ kind: "hold", why: `${said}.` });
      const filled = decide(input(strategy(body), [view(word === "buy" ? 98 : 102)], { memory: s.memory })).action;
      expect(filled).toMatchObject({ kind: "open", why: `Price traded past the limit at ${String(price)}.` });
    }
    const steps: LogStep[] = [];
    run(strategy(once), bars([...lead, [101, 101, 99, 101], [101, 101, 101, 101]]), { log: (_at, s) => void steps.push(s) });
    const placed = steps.find((s) => s.name === "limit placed")?.values;
    expect(steps.find((s) => s.name === "opened")?.values).toEqual({ price: 99.99, size: placed?.["size"] });
  });
  it("writes each order it placed and took back in the log, in one thread with its trade", () => {
    const steps: LogStep[] = [];
    run(strategy(once), bars([...lead, [101, 101, 99, 101], [101, 105, 101, 105], [105, 105, 105, 104], [104, 104, 104, 104], [104, 104, 104, 104], [104, 104, 104, 104]]), { log: (_at, s) => void steps.push(s) });
    const thread = `SOL@${String(T0 + HOUR)}`;
    expect(steps.filter((s) => s.thread === thread).map((s) => s.name)).toEqual(["open long", "limit placed", "opened", "close", "closed"]);
    expect(steps.filter((s) => s.name === "limit cancelled").map((s) => s.text)).toEqual(["It was not reached in time."]);
  });

  // Reference model, from the spec: walks the bars with one order or one trade in hand, on one side.
  // The file asks to buy after a falling bar, or to sell after a rising one.
  const near = (p: bigint, bps: bigint, up: boolean): bigint => (p * (10_000n + (up ? bps : -bps)) * 2n + 10_000n) / 20_000n;
  function reference(c: readonly Candle[], long: boolean): unknown[] {
    const out: unknown[] = [];
    let order: { price: bigint; last: number } | null = null;
    let trade: { entry: bigint; at: number } | null = null;
    /** The bar it filled on closed past the target. */
    let leaving = false;
    const end = (reason: string, time: number): void => {
      if (trade !== null) out.push({ side: long ? "long" : "short", openedAt: trade.at, closedAt: time, entry: trade.entry, reason });
      trade = null;
      leaving = false;
    };
    for (const [i, b] of c.entries()) {
      if (leaving) end("take_profit", b.time);
      const [worst, best] = long ? [b.low, b.high] : [b.high, b.low];
      const reached = (price: bigint, to: bigint, down: boolean): boolean => (down ? to <= price : to >= price);
      let fresh = false;
      if (order !== null && worst !== order.price && reached(order.price, worst, long)) {
        trade = { entry: order.price, at: b.time };
        order = null;
        fresh = true;
      }
      if (trade !== null) {
        if (reached(near(trade.entry, 100n, !long), worst, long)) end("stop_loss", b.time);
        else if (!fresh && reached(near(trade.entry, 150n, long), best, !long)) end("take_profit", b.time);
        else if (fresh && reached(near(trade.entry, 150n, long), b.close, !long)) leaving = true;
      }
      if (order !== null && i >= order.last) order = null;
      const before = c[i - 1]?.close;
      if (trade === null && order === null && before !== undefined && (long ? b.close < before : b.close > before)) order = { price: near(b.close, 60n, !long), last: i + 3 };
    }
    end("requested", (c.at(-1)?.time ?? 0) + HOUR - 1);
    return out;
  }
  const buys = strategy("if position.open:\n    return\nif close < close[1]:\n    go_long(stop=1, target=1.5, limit=0.6, wait=3)");
  const sells = strategy("if position.open:\n    return\nif close > close[1]:\n    go_short(stop=1, target=1.5, limit=0.6, wait=3)");
  const moves = fc.array(fc.tuple(fc.integer({ min: -120, max: 120 }), fc.nat({ max: 90 }), fc.nat({ max: 90 }), fc.integer({ min: -40, max: 40 })), { minLength: 5, maxLength: 48, size: "max" });
  const walk = (m: readonly (readonly [number, number, number, number])[], start: bigint): Candle[] => {
    let p = start;
    return m.map(([move, up, down, gap], i) => {
      const open = (p * BigInt(10_000 + gap)) / 10_000n;
      const close = (open * BigInt(10_000 + move)) / 10_000n;
      p = close;
      const [top, low] = open > close ? [open, close] : [close, open];
      return { time: T0 + i * HOUR, open, close, high: (top * BigInt(10_000 + up)) / 10_000n, low: (low * BigInt(10_000 - down)) / 10_000n };
    });
  };
  it("leaves at the next open when the bar it filled on closed past the target", () => {
    // Found by the property below: seed -117166720, a short at 0.01 whose bar rose to its limit and then fell through its target.
    const c = walk([[0, 0, 0, 0], [0, 0, 0, 1], [-113, 38, 0, 22], [0, 0, 0, 1], [0, 0, 0, 0]], E8 / 100n);
    expect(run(sells, c).trades).toMatchObject([{ entry: 1_006_101n, openedAt: T0 + 2 * HOUR, closedAt: T0 + 3 * HOUR, reason: "take_profit" }]);
  });
  it("MN-LO-1, MN-LO-2, MN-LO-4: trades exactly as the reference does, bar by bar, on both sides", () => {
    let trades = 0;
    fc.assert(
      fc.property(moves, fc.constantFrom(E8 / 100n, 100n * E8, 90_000n * E8), fc.boolean(), (m, start, long) => {
        const c = walk(m, start);
        const got = run(long ? buys : sells, c).trades.map(({ side, openedAt, closedAt, entry, reason }) => ({ side, openedAt, closedAt, entry, reason }));
        trades += got.length;
        expect(got).toEqual(reference(c, long));
      }),
      { numRuns: runs(500) },
    );
    expect(trades).toBeGreaterThan(runs(500));
  });
});

describe("MN-LO-3: the size of a limit order", () => {
  // Invariant: what it loses at its stop, with costs, is within the file's risk, and its value within the leverage cap.
  it("never risks more than the file allows, at any price", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1_000n, max: 10n ** 15n }), fc.integer({ min: 1, max: 1_000 }), fc.integer({ min: 10, max: 2_000 }), fc.constantFrom("long", "short"), (price, limit, stop, side) => {
        const p = strategy(`go_${side}(stop=${String(stop / 100)}, limit=${String(limit / 100)})`);
        const { resting } = decide(input(p, [view(1, { price, closed: [{ time: T0, open: price, high: price, low: price, close: price }] })])).memory;
        if (resting === null) return;
        const value = notional(resting.size, resting.price);
        const loss = (value * BigInt(stop)) / 10_000n + 2n * feeOn(value);
        expect(loss).toBeLessThanOrEqual(5n * USD);
        expect(value).toBeLessThanOrEqual(15_000n * USD);
        expect(side === "long" ? resting.price <= price : resting.price >= price).toBe(true);
      }),
      { numRuns: runs(500) },
    );
  });
});

describe("a limit order on paper, look by look", () => {
  const WAIT = 2;
  const file = strategy(`go_long(stop=5, limit=0.3, wait=${String(WAIT)})`);
  interface Model {
    judged: number;
    order: { price: bigint; bar: number } | null;
    fills: number;
  }
  interface Real {
    memory: Memory;
    now: number;
    price: bigint;
    lastClose: bigint;
    fills: number;
  }
  /** Time passes, the price moves, and Cognis looks once. The state goes through its saved form, as after a restart. */
  class Look implements fc.Command<Model, Real> {
    constructor(
      readonly minutes: number,
      readonly bps: number,
    ) {}
    check = (): boolean => true;
    run(m: Model, r: Real): void {
      const before = Math.floor(r.now / HOUR);
      r.now += this.minutes * 60_000;
      if (Math.floor(r.now / HOUR) > before) r.lastClose = r.price;
      r.price = (r.price * BigInt(10_000 + this.bps)) / 10_000n;
      const closedBar = Math.floor(r.now / HOUR) - 1;

      // The model: expire, fill or place, in that order.
      let want: "fill" | "hold" = "hold";
      if (m.order !== null && closedBar >= m.order.bar + WAIT) m.order = null;
      if (m.order !== null) {
        if (r.price < m.order.price) {
          want = "fill";
          m.order = null;
          m.fills += 1;
        }
      } else if (closedBar > m.judged) {
        m.judged = closedBar;
        m.order = { price: (r.lastClose * 9_970n * 2n + 10_000n) / 20_000n, bar: closedBar };
      }

      const time = closedBar * HOUR;
      const c: Candle = { time, open: r.lastClose, high: r.lastClose, low: r.lastClose, close: r.lastClose };
      const s: Step = decide(input(file, [view(1, { closed: [c], price: r.price })], { memory: decodeState(encodeState({ ...newState(null), memory: r.memory })).memory, now: r.now }));
      expect(s.action.kind).toBe(want === "fill" ? "open" : "hold");
      r.memory = s.memory;
      if (s.action.kind === "open") {
        const { resting } = s.memory;
        expect(s.action.limit).toBe(resting?.price);
        expect(r.price < (s.action.limit ?? 0n)).toBe(true);
        const after = opened(s.memory, file, { size: s.action.size, entry: s.action.limit ?? 0n }, time, 0n, r.now);
        expect(after).toMatchObject({ resting: null, open: { entry: resting?.price, bar: time, signalBar: resting?.bar } });
        // The trade is over at once, so the next look is flat again.
        r.memory = { ...after, open: null, tradesToday: 0 };
        r.fills += 1;
      }
      const kept: Resting | null = r.memory.resting;
      expect(kept === null ? null : { price: kept.price, bar: kept.bar / HOUR }).toEqual(m.order);
      expect(r.fills).toBe(m.fills);
    }
    toString = (): string => `look(${String(this.minutes)} min, ${String(this.bps)} bps)`;
  }
  it("MN-LO-1, MN-LO-4: places, fills and cancels as the model does", () => {
    let fills = 0;
    const looks = fc.commands([fc.tuple(fc.integer({ min: 1, max: 90 }), fc.integer({ min: -60, max: 60 })).map(([t, b]) => new Look(t, b))], { maxCommands: 50, size: "max" });
    fc.assert(
      fc.property(looks, (cs) => {
        const real: Real = { memory: NEW_MEMORY, now: T0 + HOUR, price: 100n * E8, lastClose: 100n * E8, fills: 0 };
        fc.modelRun(() => ({ model: { judged: -1, order: null, fills: 0 }, real }), cs);
        fills += real.fills;
      }),
      { numRuns: runs(300) },
    );
    expect(fills).toBeGreaterThan(runs(300));
  });

  const placed = (): Memory => decide(input(file, [view(100)])).memory;
  it("lets go of a resting order when the day is paused, and holds on when prices are missing", () => {
    const m = placed();
    expect(m.resting?.price).toBe(9_970_000_000n);
    const today = T0 / (24 * HOUR);
    expect(decide(input(file, [view(100)], { memory: { ...m, pausedDay: today } })).memory.resting).toBeNull();
    expect(decide(input(file, [view(100)], { memory: { ...m, lossesInRow: 20 } })).memory.resting).toBeNull();
    expect(decide(input(file, [view(100)], { memory: { ...m, tradesToday: 50 } })).memory.resting).toBeNull();
    const gone = decide(input(file, [], { memory: m }));
    expect([gone.action.kind, gone.memory.resting]).toEqual(["hold", m.resting]);
    expect(decide(input(file, [], { memory: m, now: T0 + 3 * HOUR })).memory.resting).toBeNull();
    // Time is up at the very end of its last bar, even while price is past it.
    expect(decide(input(file, [view(99)], { memory: m, now: T0 + 3 * HOUR - 1 })).action.kind).toBe("open");
    expect(decide(input(file, [view(99)], { memory: m, now: T0 + 3 * HOUR })).action.kind).toBe("hold");
    expect(decide(input(file, [view(99.7)], { memory: m })).action.kind).toBe("hold");
  });
  it("counts bars held and trails the stop only from when it filled", () => {
    const p = strategy("go_long(stop=5, trail=1, limit=1, wait=9)");
    const m = decide(input(p, [view(100)])).memory;
    const late = opened({ ...m, asked: m.resting?.plan ?? null }, p, { size: 1n, entry: 99n * E8 }, T0 + 4 * HOUR, 0n, T0 + 5 * HOUR);
    const closed = [bar(T0 + 4 * HOUR, 120, 120, 120, 120), bar(T0 + 5 * HOUR, 99, 99, 99, 99)];
    const s = decide(input(p, [view(99, { closed })], { memory: late, now: T0 + 6 * HOUR, account: { ...flat, positions: [{ symbol: "SOL", side: "long", size: 1n, entry: 99n * E8, mark: 99n * E8 }] } }));
    // 1% under the only close since, 99: not under the 120 that closed before it filled.
    expect(s.memory.open?.stop).toBe(9_801_000_000n);
  });
});

describe("the book in a decision", () => {
  const book = (bid: number, ask: number): BookView => ({ spreadBps: 1, bands: [{ bps: 10, bidUsd: bid, askUsd: ask }] });
  const p = strategy("go_long(stop=1, book=0.2)");
  const kind = (b: BookView | null | undefined, file = p) => decide(input(file, [view(100, b === undefined ? {} : { book: b })])).action;
  it("MN-LO-5 and 6: a missing book refuses the trade in a run, and a test leaves the check out", () => {
    expect(kind(null)).toEqual({ kind: "hold", why: "The order book could not be read." });
    expect(kind(undefined).kind).toBe("open");
    expect(kind(book(900_000, 100_000)).kind).toBe("open");
    expect(kind(book(100_000, 100_000))).toMatchObject({ kind: "hold", why: has("leans 0.00") });
    // A file that does not ask is not refused by it.
    expect(kind(null, strategy("go_long(stop=1)")).kind).toBe("open");
  });
  it("skips a market order too big for what waits nearest, but lets a limit order rest", () => {
    // 0.1% of $5,000 at a stop of 1% and costs is about $410.
    expect(kind(book(9_000, 1_000))).toMatchObject({ kind: "hold", why: has("too little waits") });
    expect(kind(book(9_000, 3_000)).kind).toBe("open");
    expect(decide(input(strategy("go_long(stop=1, book=0.2, limit=0.5)"), [view(100, { book: book(9_000, 1_000) })])).memory.resting).not.toBeNull();
    expect(decide(input(p, [view(100, { book: book(9_000, 1_000) })])).memory.judged).toEqual({ SOL: T0 });
  });
  it("takes the next market when the best one's book refuses, and logs what each book said", () => {
    const two = strategy('go_long(stop=1, book=0.2, score=2 if symbol == "SOL" else 1)', '["SOL", "ETH"]');
    const s = decide({ ...input(two, [view(100, { book: book(1_000_000, 1_000_000) }), view(50, { symbol: "ETH", book: book(9_000_000, 1_000_000) })]), log: true });
    expect(s.action).toMatchObject({ kind: "open", symbol: "ETH" });
    expect(s.log.filter((l) => l.name === "order book").map((l) => [l.symbol, l.text, l.values])).toEqual([
      ["SOL", "The order book leans 0.00 towards the trade: the file asks for 0.2.", { lean: 0, spread_bps: 1 }],
      ["ETH", "The order book leans 0.80.", { lean: 0.8, spread_bps: 1 }],
    ]);
  });
  it("MN-LO-8 and 6: asking for the book changes nothing in a test", () => {
    const m: Market = { symbol: "SOL", maxLeverage: 20, candles: bars([[100, 101, 99, 100], [100, 103, 100, 102], [102, 103, 98, 99], [99, 101, 99, 100]]) };
    const of = (body: string) => runBacktest({ playbook: strategy(body), rules: RULES, policy: POLICY, markets: [m] });
    expect(of("go_long(stop=1, target=1, book=0.9)")).toEqual(of("go_long(stop=1, target=1)"));
    expect(of("go_long(stop=1, target=1, limit=0, wait=5)")).toEqual(of("go_long(stop=1, target=1)"));
    expect(of("go_long(stop=1, target=1)").trades.length).toBeGreaterThan(0);
  });
});
