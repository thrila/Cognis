import fc from "fast-check";
import { runs } from "../../test/runs.js";
import { describe, expect, it } from "vitest";
import { SIZE_SCALE } from "../model/fixed.js";
import { runBacktest, timeline, type Market } from "./backtest.js";
import { booked, decide, NEW_MEMORY, opened, trailed, type MarketView, type Memory, type OpenTrade, type StepInput } from "./decide.js";
import { decodeState, encodeState, newState } from "./exec-state.js";
import { defaultPolicy, type AccountView, type ProgramRules } from "./guardrails.js";
import { EXAMPLES } from "./library.js";
import { EXAMPLE_PLAYBOOK, parseFile, parsePlaybook, parseRules, type Candle, type FileInput, type PlaybookInput, type ScriptPlaybook } from "./playbook.js";
import { beforeSeal, prove, sealedFrom } from "./proof.js";
import { axisOf, MAP_PARTS, MAX_TESTS, pairsNear, pairsPart } from "./sweep.js";
import { sourceOf, toSource } from "./translate.js";
import { PlaybookInput as RulesSchema } from "./playbook.js";

// Strategy files in the engine: a universe, one trade at a time, and the older rules beside them.

const E8 = 100_000_000n;
const USD = 1_000_000n;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = 20_000 * DAY;
const RULES: ProgramRules = { id: "squire", name: "Squire", accountSize: 5_000n * USD, fee: 39n * USD, dailyLossBps: 300, maxDrawdownBps: 600, profitTargetBps: 1_000, minTradingDays: 3, bestDayMaxBps: 5_000, profitSplitBps: 8_000 };
const policy = defaultPolicy(RULES);

const fileOf = (body: string, universe = '["SOL", "ETH", "BTC"]', top = ""): string => `name = "U"\nuniverse = ${universe}\ntimeframe = "1h"\ncooldown = 0\n${top}\ndef on_bar():\n${body
  .split("\n")
  .map((l) => `    ${l}`)
  .join("\n")}\n`;
const strategy = (source: string, over: Partial<FileInput> = {}): ScriptPlaybook => {
  const r = parseFile({ source, ...over });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.playbook;
};
const flat: AccountView = { starting: 5_000n * USD, startOfDay: 5_000n * USD, balance: 5_000n * USD, equity: 5_000n * USD, status: "active", dailyLocked: false, positions: [] };
const at = (price: bigint, time = T0): Candle => ({ time, open: price, high: price, low: price, close: price });
const view = (symbol: string, price: bigint, over: Partial<MarketView> = {}): MarketView => ({ symbol, maxLeverage: 10, tradable: true, closed: [at(price * E8)], price: price * E8, ...over });
const step = (playbook: ScriptPlaybook, markets: MarketView[], over: Partial<StepInput> = {}) => decide({ playbook, rules: RULES, policy, markets, account: flat, memory: NEW_MEMORY, now: T0 + HOUR, ...over });

/** A market whose bars may have gaps. */
const market = (symbol: string, moves: readonly (number | null)[]): Market => {
  let p = 100n * E8;
  return {
    symbol,
    maxLeverage: 10,
    candles: moves.flatMap((m, i) => {
      if (m === null) return [];
      const open = p;
      p = (p * BigInt(10_000 + m)) / 10_000n;
      return [{ time: T0 + i * HOUR, open, close: p, high: open > p ? open : p, low: open < p ? open : p }];
    }),
  };
};
const gappy = fc.array(fc.oneof({ weight: 6, arbitrary: fc.integer({ min: -90, max: 90 }) }, { weight: 1, arbitrary: fc.constant(null) }), { minLength: 60, maxLength: 160, size: "max" });
const three = fc.tuple(gappy, gappy, gappy).map(([a, b, c]) => [market("SOL", a), market("ETH", b), market("BTC", c)]);
/** Trades often, both ways, and ranks markets. */
const BUSY = fileOf("if position.open:\n    if position.bars > 3 or position.profit > 1:\n        go_flat()\n    return\nm = change(close, 2)\nif m > 0:\n    go_long(stop=1, target=2, hold=6, score=m)\nelse:\n    go_short(stop=1, target=2, hold=6, score=-m)");

describe("a universe", () => {
  it("takes the highest score, then the file's order, and says which market", () => {
    const byPrice = strategy(fileOf("go_long(stop=1, score=close)"));
    const s = step(byPrice, [view("SOL", 10n), view("ETH", 30n), view("BTC", 20n)]);
    expect(s.action).toMatchObject({ kind: "open", symbol: "ETH", stopBps: 100 });
    expect(s.action.why).toContain("matched on ETH");
    expect(s.memory.asked).toEqual({ symbol: "ETH", side: "long", stopBps: 100, takeBps: null, holdBars: null, trailBps: null, sizePct: 100 });
    const even = strategy(fileOf("go_short(stop=2, target=3, hold=5)"));
    // Whatever order the prices arrive in.
    expect(step(even, [view("BTC", 1n), view("ETH", 1n), view("SOL", 1n)]).action).toMatchObject({ symbol: "SOL", side: "short", stop: 102_000_000n, take: 97_000_000n });
    expect(step(even, [view("BTC", 1n), view("ETH", 1n)]).action).toMatchObject({ symbol: "ETH" });
  });

  it("judges each market once a bar, and passes over one that is shut, stale or missing", () => {
    const p = strategy(fileOf('if symbol == "SOL":\n    return\ngo_long(stop=1, score=1)'));
    const all = [view("SOL", 1n), view("ETH", 1n, { tradable: false }), view("BTC", 1n, { closed: [at(E8, T0 - 5 * HOUR)] })];
    const first = step(p, all);
    expect(first.action).toEqual({ kind: "hold", why: "SOL: No entry on the last bar. ETH: ETH is not open for trading. BTC: Prices are out of date, or the market is shut." });
    expect(first.memory.judged).toEqual({ SOL: T0 });
    // ETH's bar arrives late: it is judged then, though SOL's was judged before.
    const later = step(p, [view("SOL", 1n), view("ETH", 1n)], { memory: first.memory });
    expect(later.action).toMatchObject({ kind: "open", symbol: "ETH" });
    expect(later.memory.judged).toEqual({ SOL: T0, ETH: T0 });
    expect(step(p, [view("SOL", 1n), view("ETH", 1n)], { memory: later.memory }).action.why).toBe("SOL: Waiting for the next bar to close. ETH: Waiting for the next bar to close. BTC: Waiting for prices.");
    // A bar judged before markets were told apart counts for all of them.
    expect(step(p, [view("ETH", 1n)], { memory: { ...NEW_MEMORY, judged: { "*": T0 } } }).action.kind).toBe("hold");
  });

  it("manages the open trade from its own market, and halts on any other position", () => {
    const p = strategy(fileOf("if position.profit < -0.5:\n    go_flat()\n    return\ngo_long(stop=1, hold=3)"));
    const asked = step(p, [view("ETH", 100n)]).memory;
    const m = opened(asked, p, { size: SIZE_SCALE, entry: 100n * E8 }, T0, 5_000n * USD, T0);
    expect(m).toMatchObject({ asked: null, open: { symbol: "ETH", holdBars: 3, side: "long", stop: 99n * E8, take: null } });
    const held = (mark: bigint, symbol = "ETH"): AccountView => ({ ...flat, positions: [{ symbol, side: "long", size: SIZE_SCALE, entry: 100n * E8, mark }] });
    const on = (price: number, bars: number, markets?: MarketView[]) => {
      const c = BigInt(Math.round(price * 1e8));
      const closed = [at(c, T0 + bars * HOUR)];
      return step(p, markets ?? [{ ...view("ETH", 1n), closed, price: c }], { memory: m, account: held(c), now: T0 + (bars + 1) * HOUR }).action;
    };
    expect(on(99.8, 1)).toMatchObject({ kind: "hold" });
    expect(on(99.4, 1)).toMatchObject({ kind: "close", reason: "signal" });
    // The bar that gave the entry never ends the trade.
    expect(on(99.4, 0)).toMatchObject({ kind: "hold" });
    expect(on(99, 1)).toMatchObject({ kind: "close", reason: "stop_loss" });
    expect(on(100, 3)).toMatchObject({ kind: "close", reason: "max_hold", why: "Held for 3 bars." });
    expect(on(100, 2)).toMatchObject({ kind: "hold" });
    expect(on(100, 1, [view("SOL", 1n)])).toEqual({ kind: "hold", why: "Waiting for ETH prices." });
    expect(step(p, [view("ETH", 100n)], { memory: m, account: held(100n * E8, "SOL") }).action).toMatchObject({ kind: "halt", outcome: "stopped" });
    expect(() => opened(NEW_MEMORY, p, { size: 1n, entry: 1n }, T0, 0n, T0)).toThrow(/nothing asked for/);
  });

  it("leaves when the file asks for the other side", () => {
    const p = strategy(fileOf("if close > 100:\n    go_short(stop=1)\nelse:\n    go_long(stop=1)"));
    const memory = { ...NEW_MEMORY, open: { symbol: "SOL", holdBars: null, side: "long", size: 1n, entry: 100n * E8, stop: 1n, take: null, bar: T0 - HOUR, balanceBefore: 0n, trailBps: null, trailedTo: null, because: [], notedTo: null } } as const;
    const of = (price: bigint) => step(p, [view("SOL", price)], { memory, account: { ...flat, positions: [{ symbol: "SOL", side: "long", size: 1n, entry: 100n * E8, mark: price * E8 }] } }).action.kind;
    expect([of(101n), of(100n)]).toEqual(["close", "hold"]);
  });

  // MN-SF-6, and money: the trades' results are all of the change in balance.
  it("MN-SF-6: never holds two markets at once, nor one outside the universe", () => {
    let trades = 0;
    const seen = new Set<string>();
    fc.assert(
      fc.property(three, fc.subarray(["SOL", "ETH", "BTC"], { minLength: 1 }), (markets, universe) => {
        const r = runBacktest({ playbook: strategy(BUSY, { universe }), rules: RULES, policy, markets });
        trades += r.trades.length;
        r.trades.forEach((t, i) => {
          seen.add(t.symbol);
          expect(universe).toContain(t.symbol);
          expect(t.closedAt).toBeGreaterThanOrEqual(t.openedAt);
          const next = r.trades[i + 1];
          if (next !== undefined) expect(next.openedAt).toBeGreaterThanOrEqual(t.closedAt);
          // It opened and closed at times its own market had a bar.
          const own = markets.find((m) => m.symbol === t.symbol)?.candles ?? [];
          expect(own.some((c) => c.time === t.openedAt)).toBe(true);
        });
        expect(r.trades.reduce((s, t) => s + t.pnl, 0n)).toBe(r.netPnl);
        expect(r.verdict).not.toBe("breached");
      }),
      { numRuns: runs(200) },
    );
    expect(trades).toBeGreaterThan(runs(1_000));
    expect(seen.size).toBe(3);
  });

  it("changes no earlier trade when later bars are added, in any market", () => {
    fc.assert(
      fc.property(three, fc.integer({ min: 5, max: 160 }), (markets, cut) => {
        const run = (m: readonly Market[]) => runBacktest({ playbook: strategy(BUSY), rules: RULES, policy, markets: m }).trades;
        const part = run(markets.map((m) => ({ ...m, candles: m.candles.filter((c) => c.time < T0 + cut * HOUR) }))).filter((t) => t.reason !== "requested");
        expect(run(markets).slice(0, part.length)).toEqual(part);
      }),
      { numRuns: runs(120) },
    );
  });

  it("gives one market the same result alone or listed with markets that never signal", () => {
    fc.assert(
      fc.property(three, (markets) => {
        const only = BUSY.replace("m = change", 'if symbol != "SOL":\n        return\n    m = change');
        const alone = runBacktest({ playbook: strategy(only, { universe: ["SOL"] }), rules: RULES, policy, markets });
        const among = runBacktest({ playbook: strategy(only), rules: RULES, policy, markets });
        expect(among.trades.filter((t) => t.reason !== "requested")).toEqual(alone.trades.filter((t) => t.reason !== "requested"));
      }),
      { numRuns: runs(80) },
    );
  });
});

describe("booking a closed trade", () => {
  const p = strategy(fileOf("go_long(stop=1)"));
  const held = (over: Partial<Memory> = {}): Memory => ({ ...opened(step(p, [view("ETH", 100n)]).memory, p, { size: 5n, entry: 100n * E8 }, T0, 1_000n, T0), ...over });
  // Invariant: a day is counted once however many trades close on it; only a loss adds to the losses in a row.
  it("counts each trading day once, and only losses as losses", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 3 }), fc.bigInt({ min: -3n, max: 3n })), { maxLength: 30 }), (closes) => {
        let m: Memory = { ...NEW_MEMORY };
        const days: number[] = [];
        let [day, row] = [20_000, 0];
        for (const [later, pnl] of closes) {
          if (later > 0) row = 0;
          day += later;
          const done = booked({ ...m, open: held().open, day: m.day }, p, 1_000n + pnl, T0, day * DAY);
          row = pnl < 0n ? row + 1 : 0;
          if (!days.includes(day)) days.push(day);
          expect(done?.pnl).toBe(pnl);
          expect(done?.memory).toMatchObject({ open: null, lossesInRow: row, days });
          m = done?.memory ?? m;
        }
      }),
      { numRuns: runs(200) },
    );
    expect(booked(NEW_MEMORY, p, 5n, T0, T0)).toBeNull();
  });
  it("starts a new day's counts at zero, and keeps the same day's", () => {
    const m = held({ tradesToday: 4, lossesInRow: 2, day: T0 / DAY });
    expect(booked(m, p, 999n, T0, T0 + DAY - 1)?.memory).toMatchObject({ tradesToday: 4, lossesInRow: 3 });
    expect(booked(m, p, 999n, T0, T0 + DAY)?.memory).toMatchObject({ tradesToday: 0, lossesInRow: 1, day: T0 / DAY + 1 });
  });
  it("says money in dollars and cents, below zero too", () => {
    const said = (equity: bigint): string => {
      const { action } = step(p, [view("ETH", 100n)], { account: { ...flat, balance: equity, equity } });
      return "why" in action ? action.why : "";
    };
    expect(said(1_234_050_000n)).toContain("Equity $1234.05 reached");
    expect(said(0n)).toContain("Equity $0.00 reached");
    expect(said(-7_500_000n)).toContain("Equity -$7.50 reached");
  });
});

describe("limits of a run", () => {
  const p = strategy(fileOf("go_long(stop=1)"));
  it("counts the day a trade opens once, and keeps the days before it", () => {
    const asked = { ...step(p, [view("ETH", 100n)]).memory, days: [19_998, 19_999] };
    const first = opened(asked, p, { size: 1n, entry: E8 }, T0, 1n, T0);
    expect(first).toMatchObject({ days: [19_998, 19_999, 20_000], tradesToday: 1, day: 20_000 });
    const second = opened({ ...first, asked: asked.asked }, p, { size: 1n, entry: E8 }, T0, 1n, T0 + HOUR);
    expect(second).toMatchObject({ days: [19_998, 19_999, 20_000], tradesToday: 2 });
    expect(opened({ ...second, asked: asked.asked }, p, { size: 1n, entry: E8 }, T0, 1n, T0 + DAY)).toMatchObject({ days: [19_998, 19_999, 20_000, 20_001], tradesToday: 1 });
  });
  it("lets a trade in on the first bar after the cool-down, and not one before", () => {
    const wait = (waitUntil: number) => step(p, [view("ETH", 100n)], { memory: { ...NEW_MEMORY, waitUntil } }).action.kind;
    expect([wait(T0), wait(T0 + 1)]).toEqual(["open", "hold"]);
  });
  it("says why it stops, waits or leaves", () => {
    const why = (over: Partial<StepInput>, markets = [view("ETH", 100n)]): string => {
      const { action } = step(p, markets, over);
      return `${action.kind}: ${"why" in action ? action.why : ""}`;
    };
    const with_ = (over: Partial<AccountView>) => ({ account: { ...flat, ...over } });
    expect(why(with_({ status: "passed" }))).toBe("halt: The challenge passed.");
    expect(why(with_({ status: "breached" }))).toBe("halt: The account hit the program's drawdown limit.");
    expect(why(with_({ dailyLocked: true }))).toBe("hold: The venue locked the account for the day.");
    expect(why(with_({ balance: 5_600n * USD, equity: 5_600n * USD }))).toBe("halt: The profit target is banked. The program still needs 3 more trading days.");
    expect(why({ ...with_({ balance: 5_600n * USD, equity: 5_600n * USD }), memory: { ...NEW_MEMORY, days: [1, 2] } })).toBe("halt: The profit target is banked. The program still needs 1 more trading day.");
    expect(why({ ...with_({ balance: 5_600n * USD, equity: 5_600n * USD }), memory: { ...NEW_MEMORY, days: [1, 2, 3] } })).toBe("halt: The profit target is banked.");
    expect(why({ memory: { ...NEW_MEMORY, day: T0 / DAY, pausedDay: T0 / DAY } })).toBe("hold: Paused until 00:00 UTC.");
    expect(why({ memory: { ...NEW_MEMORY, day: T0 / DAY, lossesInRow: 99 } })).toBe("hold: 99 losses in a row.");
    expect(why({ memory: { ...NEW_MEMORY, day: T0 / DAY, tradesToday: 999 } })).toBe("hold: Today's trade limit is reached.");
  });
  // Invariant: the worst loss shown is never kinder than the truth, and off by less than one basis point.
  it("rounds the worst loss up, never down", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -300, max: 300 }), { minLength: 40, maxLength: 80 }), (moves) => {
        const r = runBacktest({ playbook: strategy(fileOf("go_long(stop=5)", '["SOL"]')), rules: RULES, policy, markets: [market("SOL", moves)] });
        const low = r.curve.reduce((m, c) => (c.equity < m ? c.equity : m), RULES.accountSize);
        // The curve holds each bar's close; the worst loss also counts what happened inside a bar.
        expect(BigInt(r.worstDrawdownBps) * RULES.accountSize).toBeGreaterThanOrEqual((RULES.accountSize - low) * 10_000n);
        if (r.trades.length === 0) expect(r.worstDrawdownBps).toBe(0);
      }),
      { numRuns: runs(100) },
    );
    const still = runBacktest({ playbook: strategy(fileOf("if close < 0:\n    go_long(stop=1)", '["SOL"]')), rules: RULES, policy, markets: [market("SOL", [0, 0, 0])] });
    expect([still.worstDrawdownBps, still.worstDayBps, still.from, still.to, still.bars]).toEqual([0, 0, T0, T0 + 3 * HOUR, 3]);
  });
});

describe("a trailing stop", () => {
  const open = (side: "long" | "short", trailBps: number | null): OpenTrade => ({ symbol: "SOL", holdBars: null, side, size: 1n, entry: 100n * E8, stop: side === "long" ? 95n * E8 : 105n * E8, take: null, bar: T0, balanceBefore: 0n, trailBps, trailedTo: null, because: [], notedTo: null });
  const priced = fc.array(fc.bigInt({ min: 50n * E8, max: 200n * E8 }), { minLength: 1, maxLength: 60 });
  // Invariant: it is the nearest of where it began and every close since at its distance. How often
  // it was looked at, and so whether a run was live or a test, makes no difference.
  it("MN-SF-8: follows every close, never moves back, and does not care when it is looked at", () => {
    fc.assert(
      fc.property(fc.constantFrom("long", "short"), fc.integer({ min: 10, max: 2_000 }), priced, fc.array(fc.nat({ max: 59 }), { maxLength: 20 }), (side, bps, prices, looks) => {
        const bars = prices.map((p, i) => at(p, T0 + i * HOUR));
        const last = bars.length - 1;
        const once = trailed(open(side, bps), bars, last);
        let often = open(side, bps);
        for (const i of [...new Set(looks)].sort((a, b) => a - b).filter((k) => k < last)) {
          const next = trailed(often, bars, i);
          expect(side === "long" ? next.stop >= often.stop : next.stop <= often.stop).toBe(true);
          often = next;
        }
        expect(trailed(often, bars, last).stop).toBe(once.stop);
        // The bar whose close gave the signal is not one of them.
        const all = prices.slice(1).map((p) => (side === "long" ? p - (p * BigInt(bps)) / 10_000n : p + (p * BigInt(bps)) / 10_000n));
        const want = all.reduce((m, s) => (side === "long" ? (s > m ? s : m) : s < m ? s : m), open(side, bps).stop);
        const off = once.stop - want;
        expect(off <= 1n && off >= -1n).toBe(true);
        expect(trailed(open(side, null), bars, last)).toEqual(open(side, null));
      }),
    );
  });
  it("MN-SF-8: keeps the stop it reached when only the newest bar is still in view, as in a live run", () => {
    const p = strategy(fileOf("if not position.open:\n    go_long(stop=5, trail=2)", '["SOL"]'));
    const held = (memory: Memory, closed: Candle[], price: bigint) => step(p, [view("SOL", 1n, { closed, price })], { memory, now: (closed.at(-1)?.time ?? 0) + HOUR, account: { ...flat, positions: [{ symbol: "SOL", side: "long", size: 1n, entry: 100n * E8, mark: price }] } });
    const start: Memory = { ...NEW_MEMORY, day: T0 / DAY, open: open("long", 200) };
    const high = held(start, [at(100n * E8, T0), at(110n * E8, T0 + HOUR)], 110n * E8);
    expect(high.action).toMatchObject({ kind: "hold" });
    expect(high.memory.open).toMatchObject({ stop: 10_780_000_000n, trailedTo: T0 + HOUR });
    // 107 is above where the stop began and above 2% from this bar's close, but under the one it reached.
    expect(held(high.memory, [at(107n * E8, T0 + 2 * HOUR)], 107n * E8).action).toMatchObject({ kind: "close", reason: "stop_loss", why: "Price reached the trailing stop." });
    expect(held(start, [at(107n * E8, T0 + 2 * HOUR)], 107n * E8).action.kind).toBe("hold");
  });
  it("closes a winner on the way back, in a backtest and step by step", () => {
    const run = (extra: string) => runBacktest({ playbook: strategy(fileOf(`if position.open:\n    return\nif close[1] < 100.5 and close >= 100.5:\n    go_long(stop=5${extra})`, '["SOL"]')), rules: RULES, policy, markets: [market("SOL", [0, 0, 60, 100, 100, 100, 100, 100, -150, -150, -150, -150, 0, 0])] }).trades;
    const [plain, following] = [run("")[0], run(", trail=2")[0]];
    expect(following?.reason).toBe("stop_loss");
    expect((following?.pnl ?? 0n) > 0n && (following?.closedAt ?? 0) < (plain?.closedAt ?? 0)).toBe(true);
    expect(following?.stopBps).toBe(500);
  });
});

describe("size and reasons", () => {
  // Invariant: a share of the risk never costs more at the stop than the whole of it, nor than the file allows.
  it("MN-SF-8: size only ever takes less", () => {
    const risk = (size: string): bigint => {
      const { action } = step(strategy(fileOf(`go_long(stop=1${size})`)), [view("ETH", 100n)]);
      return action.kind === "open" ? action.risk : 0n;
    };
    const full = risk("");
    expect(full <= (5_000n * USD * 50n) / 10_000n).toBe(true);
    for (let z = 10; z <= 100; z += 1) {
      const part = risk(`, size=${String(z / 100)}`);
      expect(part <= full && part <= (full * BigInt(z)) / 100n + 1n).toBe(true);
    }
    expect(risk(", size=0.5") * 100n > full * 45n).toBe(true);
  });
  it("carries the reasons from the file to the order and the trade", () => {
    const p = strategy(fileOf('a = signal("cheap", close < 1000)\nsignal("never", close < 0)\nif a:\n    go_long(stop=1, hold=2)'));
    const { action } = step(p, [view("ETH", 100n)]);
    expect(action).toMatchObject({ kind: "open", because: ["cheap"] });
    expect("why" in action ? action.why : "").toContain("Entry rules matched on ETH: cheap. Risking");
    const r = runBacktest({ playbook: p, rules: RULES, policy, markets: [market("SOL", [0, 0, 0, 0, 0, 0])] });
    expect(r.trades.length).toBeGreaterThan(0);
    for (const t of r.trades) expect(t.because).toEqual(["cheap"]);
  });
});

describe("holding for a number of bars", () => {
  // Invariant: with no gaps, a trade that runs out of time lasts exactly the bars it was given, from
  // the fill after its signal to the fill after the last of them. The live executor also counts from the signal's bar.
  it("lasts exactly as many bars as it was given in a backtest", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), fc.array(fc.integer({ min: -20, max: 20 }), { minLength: 80, maxLength: 120 }), (hold, moves) => {
        const file = strategy(fileOf(`go_long(stop=20, hold=${String(hold)})`, '["SOL"]'));
        const old = parseRules({ name: "Old", symbol: "SOL", timeframe: "1h", side: "long", entry: { any: [{ metric: "price", op: ">", value: 0 }] }, exit: { stop_loss_pct: 20, max_hold_bars: hold }, risk: { risk_per_trade_pct: 0.5, max_leverage: 3, cooldown_bars: 0 } });
        if (!old.ok) throw new Error(JSON.stringify(old.issues));
        for (const playbook of [file, old.playbook]) {
          const timed = runBacktest({ playbook, rules: RULES, policy, markets: [market("SOL", moves)] }).trades.filter((t) => t.reason === "max_hold");
          expect(timed.length).toBeGreaterThan(0);
          for (const t of timed) expect(t.closedAt - t.openedAt).toBe(hold * HOUR);
        }
      }),
      { numRuns: runs(60) },
    );
  });
});

describe("the seal over a universe", () => {
  it("MN-SF-7: is one moment for every market, and nothing decided before it changes with what is after", () => {
    fc.assert(
      fc.property(three, three, (a, b) => {
        const times = timeline(a);
        const seal = times[sealedFrom(times.length)] ?? 0;
        expect(times).toEqual([...new Set(a.flatMap((m) => m.candles.map((c) => c.time)))].sort((x, y) => x - y));
        for (const m of beforeSeal(a)) {
          for (const c of m.candles) expect(c.time).toBeLessThan(seal);
          expect(m.candles).toEqual(a.find((x) => x.symbol === m.symbol)?.candles.filter((c) => c.time < seal));
        }
        const swapped = a.map((m, i) => ({ ...m, candles: m.candles.map((c) => (c.time < seal ? c : { ...(b[i]?.candles[0] ?? c), time: c.time })) }));
        const [x, y] = [a, swapped].map((markets) => prove({ playbook: strategy(BUSY), rules: RULES, policy, markets }));
        expect([y?.rounds, y?.test, y?.sizing]).toEqual([x?.rounds, x?.test, x?.sizing]);
        expect(x?.sealedFrom).toBe(seal);
      }),
      { numRuns: runs(40) },
    );
  });
  it("handles no market, and one", () => {
    expect([timeline([]), beforeSeal([])]).toEqual([[], []]);
    expect(runBacktest({ playbook: strategy(BUSY), rules: RULES, policy, markets: [] })).toMatchObject({ verdict: "no_trades", from: 0, to: 0, bars: 0, netPnl: 0n });
  });
});

const condition = fc
  .record({ metric: fc.constantFrom("change_pct", "rsi", "vs_sma_pct", "vs_high_pct", "vs_low_pct"), op: fc.constantFrom(">", "<", ">=", "<="), value: fc.integer({ min: -300, max: 300 }), bars: fc.integer({ min: 2, max: 20 }) })
  // Never a value a price can land on exactly: a fraction and a double may round that either way.
  .map((c) => ({ ...c, value: Number((c.metric === "rsi" ? 50 + c.value / 10 + 0.0005 : c.value / 100 + 0.0005).toFixed(4)) }));
const rules: fc.Arbitrary<PlaybookInput> = fc
  .record({ mode: fc.boolean(), entry: fc.array(condition, { minLength: 1, maxLength: 3 }), exit: fc.array(condition, { maxLength: 2 }), side: fc.constantFrom("long", "short"), stop: fc.integer({ min: 30, max: 300 }), take: fc.option(fc.integer({ min: 30, max: 300 })), hold: fc.option(fc.integer({ min: 1, max: 20 })), cooldown: fc.integer({ min: 0, max: 3 }) })
  .map((r) => ({
    name: 'Old "one"',
    symbol: "SOL",
    timeframe: "1h",
    side: r.side,
    entry: r.mode ? { all: r.entry } : { any: r.entry },
    exit: { stop_loss_pct: r.stop / 100, ...(r.take === null ? {} : { take_profit_pct: r.take / 100 }), ...(r.hold === null ? {} : { max_hold_bars: r.hold }), ...(r.exit.length === 0 ? {} : { any: r.exit }) },
    risk: { risk_per_trade_pct: 0.5, max_leverage: 3, cooldown_bars: r.cooldown },
  }));

describe("older playbooks", () => {
  // Two implementations of one meaning: exact fractions, and the language.
  const bothWays = (input: PlaybookInput, moves: readonly (number | null)[]): number => {
    const old = parseRules(input);
    if (!old.ok) throw new Error(JSON.stringify(old.issues));
    const file = strategy(toSource(RulesSchema.parse(input)));
    expect(file).toMatchObject({ name: "Old 'one'", universe: ["SOL"], timeframe: "1h", riskBps: old.playbook.riskBps, leverageX100: old.playbook.leverageX100, cooldownBars: old.playbook.cooldownBars });
    const markets = [market("SOL", moves)];
    // From where both have every bar they read: a file waits for all of its lines, old rules for each.
    // Counted in bars, not hours: a market with gaps has fewer of them.
    const from = markets[0]?.candles[30]?.time ?? Infinity;
    const [a, b] = [old.playbook, file].map((playbook) => runBacktest({ playbook, rules: RULES, policy, markets, from }));
    expect(b?.trades).toEqual(a?.trades);
    return a?.trades.length ?? 0;
  };
  it("ask for the same trades as the file they are shown as", () => {
    let trades = 0;
    fc.assert(
      fc.property(rules, gappy, (input, moves) => {
        trades += bothWays(input, moves);
      }),
      { numRuns: runs(400) },
    );
    expect(trades).toBeGreaterThan(runs(1_000));
  });
  it("ask for the same trades when many bars are missing at the start", () => {
    // Found by the property above, seed -1495337299: 30 hours in, only 18 bars had come, and a rule read 19.
    const rule = (bars: number) => ({ metric: "change_pct" as const, op: ">" as const, value: 0.0005, bars });
    const _ = null;
    // Its prices then move on, so that both sides trade from where they are compared.
    const moves = [_, _, _, _, _, _, _, _, 0, 0, _, 0, 0, 0, 0, _, _, 0, 0, _, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, _, 0, 0, _, 0, 0, 0, _, 0, _, 0, 0, 0, 0, _, 0, _, 0, 0, 0, 0, 0, _, 0, 0, 0, 0, _, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(bothWays({ name: 'Old "one"', symbol: "SOL", timeframe: "1h", side: "long", entry: { any: [rule(2)] }, exit: { stop_loss_pct: 0.3, any: [rule(19)] }, risk: { risk_per_trade_pct: 0.5, max_leverage: 3, cooldown_bars: 0 } }, [...moves, ...Array.from({ length: 60 }, (_, i) => [40, -30, 10][i % 3] ?? 0)])).toBeGreaterThan(3);
  });
  it("are shown with their numbers as variables, and only when they are one", () => {
    const source = sourceOf(EXAMPLE_PLAYBOOK) ?? "";
    expect(strategy(source).script.params.map((p) => [p.name, p.value])).toEqual([["stop_pct", 1.5], ["target_pct", 3], ["entry_rsi", 35], ["entry_gap", -6]]);
    expect(source).toContain("rsi(close, 14) < entry_rsi\n        and (close / sma(close, 100) - 1) * 100 > entry_gap");
    expect(sourceOf({ source: "x" })).toBeNull();
    const price = { ...EXAMPLE_PLAYBOOK, entry: { any: [{ metric: "price", op: ">", value: 0 }, { metric: "price", op: "<", value: -5 }, { metric: "price", op: "<", value: 250 }] } };
    expect(strategy(sourceOf(price) ?? "").script.params.slice(2).map((p) => [p.name, p.value, p.range?.min, p.range?.max])).toEqual([["entry_price", 0, -1, 1], ["entry_price_2", -5, -11, 6], ["entry_price_3", 250, 125, 500]]);
  });
  it("still parse, and a file is told apart from them", () => {
    expect(parsePlaybook(EXAMPLE_PLAYBOOK)).toMatchObject({ ok: true, playbook: { kind: "rules", universe: ["SOL"] } });
    expect(parsePlaybook({ source: EXAMPLES[0]?.source ?? "" })).toMatchObject({ ok: true, playbook: { kind: "script", symbol: "BTC", universe: ["BTC", "ETH", "SOL"], cooldownBars: 2, riskBps: 50, leverageX100: 300 } });
    expect(parsePlaybook({ source: "name = 1" })).toMatchObject({ ok: false, issues: [{ path: "source", line: 1, column: 1 }] });
    expect(parsePlaybook({ source: "x", other: 1 })).toMatchObject({ ok: false, issues: [{ path: "(root)" }] });
    expect(parsePlaybook({ source: "x", universe: ["bad symbol"] })).toMatchObject({ ok: false, issues: [{ path: "universe[0]" }] });
  });
});

describe("saved state", () => {
  it("survives being written and read, and reads what was saved before universes", () => {
    const p = strategy(fileOf("go_long(stop=1, target=2, hold=3, trail=0.5, size=0.4)"));
    const memory = opened(step(p, [view("ETH", 100n)]).memory, p, { size: 5n, entry: E8 }, T0, 7n, T0);
    const asked = step(p, [view("ETH", 100n)]).memory;
    for (const m of [memory, asked]) expect(decodeState(encodeState({ ...newState(null), memory: m })).memory).toEqual(m);
    const old = { memory: { day: 1, tradesToday: 2, lossesInRow: 0, open: { side: "long", size: "5", entry: "6", stop: "4", take: null, bar: 9, balanceBefore: "7" }, judgedBar: 77, waitUntil: 0, pausedDay: null, days: [1] }, paper: null, seen: null, failures: 0, rejections: 0, lastPoint: 0 };
    expect(decodeState(JSON.stringify(old)).memory).toEqual({ day: 1, tradesToday: 2, lossesInRow: 0, open: { symbol: null, holdBars: null, side: "long", size: 5n, entry: 6n, stop: 4n, take: null, bar: 9, balanceBefore: 7n, trailBps: null, trailedTo: null, because: [], notedTo: null }, judged: { "*": 77 }, asked: null, resting: null, askedFor: [], lit: {}, waitUntil: 0, pausedDay: null, days: [1] });
  });
});

describe("a map over two variables", () => {
  const param = fc
    .record({ min: fc.integer({ min: -1_000, max: 1_000 }), wide: fc.integer({ min: 1, max: 5_000 }), step: fc.integer({ min: 1, max: 50 }), scale: fc.constantFrom(1, 10, 100), where: fc.double({ min: 0, max: 1, noNaN: true }) })
    .map((r) => {
      const [min, max] = [r.min / r.scale, (r.min + r.wide) / r.scale];
      return { name: "n", label: "n", initial: min, value: Math.min(max, min + (max - min) * r.where), range: { min, max, step: Math.min(r.step, r.wide) / r.scale } };
    });
  it("MN-SW-2, MN-SF-4: covers every pair once in four parts, inside the bounds, with the strategy's own", () => {
    fc.assert(
      fc.property(param, param, (a, b) => {
        const [x, y] = [axisOf(a), axisOf(b)];
        if (x === null || y === null) throw new Error("no axis");
        for (const [axis, p] of [[x, a], [y, b]] as const) {
          expect(axis.values.length).toBeLessThanOrEqual(12);
          expect(axis.values[axis.own]).toBe(p.value);
          axis.values.forEach((v, i) => {
            expect(v >= p.range.min && v <= p.range.max).toBe(true);
            if (i > 0) expect(v).toBeGreaterThan(axis.values[i - 1] ?? Infinity);
          });
        }
        const parts = Array.from({ length: MAP_PARTS }, (_, n) => pairsPart(x, y, n));
        for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_TESTS);
        const all = parts.flat().map((p) => `${String(p.x)} ${String(p.y)}`);
        expect(new Set(all).size).toBe(all.length);
        expect(all.length).toBe(x.values.length * y.values.length);
        const near = pairsNear(x, y);
        expect(near.length).toBeLessThanOrEqual(9);
        expect(near).toContainEqual({ x: a.value, y: b.value });
      }),
      { numRuns: runs(1_000) },
    );
  });
  it("spreads over the whole range, or takes every value there is", () => {
    const of = (min: number, max: number, step: number, value: number) => axisOf({ name: "n", label: "N", initial: value, value, range: { min, max, step } });
    expect(of(1, 5, 1, 3)).toEqual({ name: "n", label: "N", values: [1, 2, 3, 4, 5], own: 2 });
    expect(of(0, 110, 1, 47)).toEqual({ name: "n", label: "N", values: [0, 10, 20, 30, 40, 47, 60, 70, 80, 90, 100, 110], own: 5 });
    expect(axisOf({ name: "on", label: "On", value: true, initial: true, range: null })).toBeNull();
    const x = of(1, 5, 1, 3);
    if (x === null) throw new Error("no axis");
    expect(pairsPart(x, null, 0)).toEqual([{ x: 1, y: null }, { x: 5, y: null }]);
    expect(pairsNear(x, null)).toEqual([{ x: 1, y: null }, { x: 3, y: null }, { x: 5, y: null }]);
  });
});
