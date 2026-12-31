import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { BAR_MS, type Candle, type ProgramRules, type Timeframe } from "../model/venue.js";
import { runBacktest } from "./backtest.js";
import { dayView, leadFor } from "./day-view.js";
import { defaultPolicy } from "./guardrails.js";
import { parseFile, tapeFor, type ScriptPlaybook } from "./playbook.js";
import { DAY_MS } from "./script/day.js";
import { draftOf, everyTime, levelsFor, nearest, NEAR, ownLine, reachOf, usualExits, WAYS, wordsOf } from "./setup.js";

// SPEC.md "Day levels, and a strategy from a marked chart": from marks to a rule, and what is drawn.

const T0 = 20_000 * DAY_MS;
const USD = 1_000_000n;
const e8 = (v: number): bigint => BigInt(Math.round(v * 1e8));
const RULES: ProgramRules = { id: "x", name: "X", accountSize: 5_000n * USD, fee: 0n, dailyLossBps: 9_000, maxDrawdownBps: 9_000, profitTargetBps: 1_000_000, minTradingDays: 0, bestDayMaxBps: null, profitSplitBps: 8_000 };
const POLICY = { ...defaultPolicy(RULES), max_trades_per_day: 50, max_losses_in_row: 20, daily_profit_cap_bps: null };
const book = (source: string): ScriptPlaybook => {
  const r = parseFile({ source });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.playbook;
};

/** A market that wanders, bar by bar. */
const walk = (count: number, timeframe: Timeframe = "1h", wild = 0.01) =>
  fc
    .array(fc.record({ move: fc.double({ min: -1, max: 1, noNaN: true }), up: fc.double({ min: 0, max: 1, noNaN: true }), down: fc.double({ min: 0, max: 1, noNaN: true }), volume: fc.double({ min: 0.01, max: 1_000, noNaN: true }) }), { minLength: count, maxLength: count })
    .map((rows): Candle[] => {
      let last = 100;
      return rows.map((r, i) => {
        const open = last;
        last = open * (1 + r.move * wild);
        return { time: T0 + i * BAR_MS[timeframe], open: e8(open), high: e8(Math.max(open, last) * (1 + (r.up * wild) / 2)), low: e8(Math.min(open, last) * (1 - (r.down * wild) / 2)), close: e8(last), volume: e8(r.volume) };
      });
    });
const n8 = (v: bigint | undefined): number => Number(v ?? 0n) / 1e8;

/** Every line there is and its unit, as a file reads them, over the bars from `a` to `b`. */
const linesAt = (candles: readonly Candle[], a: number, b: number, timeframe: Timeframe = "1h") =>
  new Map(
    levelsFor(timeframe).map((l) => {
      const s = book(`name = "L"\nuniverse = ["SOL"]\ntimeframe = "${timeframe}"\nplot(${l.code})\nplot(${l.unit.code})\ndef on_bar():\n    go_long(stop=1)\n`);
      const [at, unit] = s.script.look(tapeFor(s, candles, undefined), a, b, "SOL").plots.map((p) => p.values);
      return [l.id, { level: l, at: at ?? [], unit: unit ?? [] }] as const;
    }),
  );
const EXITS = usualExits("1h");

describe("the lines near a marked bar", () => {
  // MN-DL-1 and MN-DL-3. Invariant: each is the number a file reads at that bar's close, whatever came after; it is
  // there exactly when the bar came near it or crossed it, says which of the two it did, and the nearest is first.
  it("are what a file reads there, and no later bar changes them", () => {
    fc.assert(
      fc.property(walk(260), walk(260), fc.integer({ min: 225, max: 258 }), fc.constantFrom("long" as const, "short" as const), (candles, other, i, side) => {
        const got = nearest(candles, i, side, "1h");
        expect(nearest([...candles.slice(0, i + 1), ...other.slice(i + 1)], i, side, "1h")).toEqual(got);
        const [bar, was] = [candles[i], n8(candles[i - 1]?.close)];
        const want = [...linesAt(candles, i - 1, i)].flatMap(([id, { at, unit }]) => {
          const [before, now, u] = [at[0] ?? null, at[1] ?? null, unit[1] ?? null];
          if (now === null || u === null) return [];
          const long = side === "long";
          const units = (long ? n8(bar?.low) - now : now - n8(bar?.high)) / u;
          const right = long ? n8(bar?.close) > now : n8(bar?.close) < now;
          const broke = right && before !== null && (long ? was <= before : was >= before);
          const near = units >= -NEAR && units <= NEAR;
          return near || broke ? [[id, now, [...(right && units <= NEAR ? ["bounce"] : []), ...(broke ? ["break"] : [])]] as const] : [];
        });
        expect(new Map(got.map((g) => [g.level, [g.price, g.did]]))).toEqual(new Map(want.map(([id, now, did]) => [id, [now, did]])));
        const far = got.map((g) => Math.abs(g.units));
        expect(far).toEqual([...far].sort((a, b) => a - b));
      }),
      { numRuns: runs(30) },
    );
  });
  it("MN-DL-2: holds none of a day's levels on a day with a hole or on 4h bars, and the other lines still", () => {
    const flat = Array.from({ length: 160 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(100 + (i % 3)), low: e8(99), close: e8(100), volume: e8(1) }));
    const kinds = (bars: readonly Candle[], t: Timeframe = "1h") => {
      const day = new Set(levelsFor("1h").filter((l) => l.unit.name === "σ").map((l) => l.id));
      const near = nearest(bars, bars.length - 1, "long", t).map((x) => day.has(x.level));
      return [near.includes(true), near.includes(false)];
    };
    expect(kinds(flat)).toEqual([true, true]);
    expect(kinds(flat.filter((_, i) => i !== 150))).toEqual([false, true]);
    expect(kinds(flat.map((c, i) => (i === 150 ? { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close } : c)))).toEqual([false, true]);
    expect(kinds(flat.map((c, i) => ({ ...c, time: T0 + i * BAR_MS["4h"] })), "4h")).toEqual([false, true]);
    expect(nearest(flat, 0, "long", "1h")).toEqual([]);
  });
  it("takes any line of the language", () => {
    const flat = Array.from({ length: 60 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(101), low: e8(99), close: e8(100.5), volume: e8(1) }));
    expect(nearest(flat, 59, "long", "1h", ownLine("sma(low, 34)")).find((n) => n.level === "own")).toMatchObject({ price: 99, did: ["bounce"] });
    expect(nearest(flat, 59, "long", "1h", ownLine("sma(low, 34) * 2")).some((n) => n.level === "own")).toBe(false);
  });
  it("sets the least reach that takes in every mark that came back", () => {
    const near = (units: number, did: readonly ("bounce" | "break")[] = ["bounce"]) => ({ level: "poc", name: "", price: 1, off: 0, units, unit: "σ", did });
    expect([reachOf([near(-0.3)]), reachOf([near(0.11), near(0.2)]), reachOf([near(0.21)]), reachOf([near(0.1), near(0.4, [])]), reachOf([near(0.5)])]).toEqual([0.05, 0.2, 0.25, 0.1, 0.5]);
  });
});

describe("a drafted file", () => {
  // Every line, side, way and bar length there is: a finite set, tried whole.
  it("reads, for every line, side, way and bar length, and says the same in words", () => {
    let tried = 0;
    for (const timeframe of ["5m", "15m", "1h", "4h"] as const)
      for (const side of ["long", "short"] as const)
        for (const way of WAYS)
          for (const level of [...levelsFor(timeframe), ownLine("sma(close, 34)")]) {
            const d = { symbol: "SOL", timeframe, side, level, way, reach: 0.15, exits: { room: 0.3, reward: 2, hold: 7 } };
            const p = book(draftOf(d));
            tried += 1;
            expect(p.script.sides).toEqual([side]);
            expect(p.script.about).toBe(wordsOf(d));
            expect(wordsOf(d)).toContain(level.name);
            expect(wordsOf(d)).toMatch(side === "long" ? (way === "bounce" ? /^Buy .*dips.*back above it/ : /^Buy .*closes above/) : way === "bounce" ? /^Sell short .*rises.*back below it/ : /^Sell short .*closes below/);
          }
    expect(tried).toBeGreaterThan(200);
    const said = (hold: number, timeframe: Timeframe) => wordsOf({ symbol: "SOL", timeframe, side: "long", level: ownLine("x"), way: "break", reach: 0.1, exits: { room: 1, reward: 2, hold } });
    expect([said(24, "1h"), said(1, "1h"), said(3, "5m"), said(12, "4h")].map((w) => /Out after (.*)\.$/.exec(w)?.[1])).toEqual(["1 day", "1 hour", "15 minutes", "2 days"]);
  });
  // Reference: the rule written out by hand on the lines a file reads.
  it("trades exactly where its words say", () => {
    fc.assert(
      fc.property(walk(330), fc.constantFrom(...levelsFor("1h").map((l) => l.id)), fc.constantFrom("long" as const, "short" as const), fc.constantFrom(...WAYS), fc.constantFrom(0.05, 0.2, 0.5), (candles, id, side, way, reach) => {
        const it = linesAt(candles, 0, candles.length - 1).get(id);
        if (it === undefined) throw new Error(id);
        const p = book(draftOf({ symbol: "SOL", timeframe: "1h", side, level: it.level, way, reach, exits: EXITS }));
        const seen = everyTime(p.script, candles, "SOL").map((t) => t.time);
        const want = candles.flatMap((c, i) => {
          const [l, d, was] = [it.at[i] ?? null, it.unit[i] ?? null, it.at[i - 1] ?? null];
          if (i < p.script.need || i === candles.length - 1 || l === null || d === null || (it.level.today && Math.floor(c.time / 3_600_000) % 24 < 2)) return [];
          const long = side === "long";
          const right = long ? n8(c.close) > l : n8(c.close) < l;
          const last = n8(candles[i - 1]?.close);
          const does = way === "break" ? was !== null && (long ? last <= was : last >= was) : long ? n8(c.low) <= l + reach * d : n8(c.high) >= l - reach * d;
          return right && does ? [c.time] : [];
        });
        expect(seen).toEqual(want);
      }),
      { numRuns: runs(60) },
    );
  });
});

describe("every time a rule was true", () => {
  // Reference: the backtester. Invariant: a trade it made that ended at its stop, target or hold ends at the same
  // price here, and its fees and slippage are the same share of the trade.
  it("ends each trade where a backtest does", () => {
    let compared = 0;
    fc.assert(
      fc.property(walk(260, "1h", 0.006), fc.constantFrom("long" as const, "short" as const), fc.constantFrom("vwap", "prev_poc", "vwap-1", "ema20", "high20"), fc.constantFrom(...WAYS), (candles, side, id, way) => {
        const level = levelsFor("1h").find((l) => l.id === id);
        if (level === undefined) throw new Error(id);
        const p = book(draftOf({ symbol: "SOL", timeframe: "1h", side, level, way, reach: 0.2, exits: { room: 0.5, reward: 1.2, hold: 9 } }));
        const all = new Map(everyTime(p.script, candles, "SOL").map((t) => [t.time, t]));
        const test = runBacktest({ playbook: p, rules: RULES, policy: POLICY, markets: [{ symbol: "SOL", maxLeverage: 20, candles }] });
        for (const t of test.trades) {
          const mine = all.get(t.openedAt - BAR_MS["1h"]);
          expect(mine?.entry).toBe(t.entry);
          if (t.reason !== "stop_loss" && t.reason !== "take_profit" && t.reason !== "max_hold") continue;
          compared += 1;
          expect(mine?.exit).toBe(t.exit);
          const paid = Number(t.size) * Number(t.entry) * 1e-8;
          expect(Math.abs((mine?.pct ?? NaN) - (Number(t.pnl) / paid) * 100)).toBeLessThan(0.002);
        }
      }),
      { numRuns: runs(80) },
    );
    expect(compared).toBeGreaterThan(20);
  });
  it("counts a bar that reaches both as lost, and leaves a trade that has not ended open", () => {
    const flat = (i: number, over: Partial<Candle> = {}): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(100.1), low: e8(99.9), close: e8(100), volume: e8(1), ...over });
    const p = book('name = "B"\nuniverse = ["SOL"]\ntimeframe = "1h"\ndef on_bar():\n    if hour == 3:\n        go_long(stop=1, target=1)\n');
    const both = everyTime(p.script, Array.from({ length: 8 }, (_, i) => flat(i, i === 6 ? { high: e8(105), low: e8(95) } : {})), "SOL");
    expect(both).toHaveLength(1);
    // The stop is 1%; 5 bps of slippage and 3.5 bps of fee a side come on top.
    expect(both[0]?.pct).toBeCloseTo(-1.12, 1);
    expect(everyTime(p.script, Array.from({ length: 6 }, (_, i) => flat(i)), "SOL")).toMatchObject([{ exit: null, pct: null }]);
    expect(everyTime(p.script, Array.from({ length: 4 }, (_, i) => flat(i)), "SOL")).toEqual([]);
  });
});

describe("what a chart draws", () => {
  it("keeps today's profile while the newest bar has no volume yet, and shows none for a day with a hole", () => {
    const bars = Array.from({ length: 60 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(100 + (i % 3)), low: e8(99), close: e8(100), volume: e8(1) }));
    const bare = (gone: readonly number[]): Candle[] => bars.map((c, i) => (gone.includes(i) ? { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close } : c));
    const whole = dayView(bars.slice(0, 59), "1h", 24).days;
    expect(whole.map((d) => d.done)).toEqual([true, false]);
    expect(dayView(bare([59]), "1h", 24).days).toEqual(whole);
    expect(dayView(bare([58, 59]), "1h", 24).days).toHaveLength(1);
    expect(dayView(bare([50]), "1h", 24).days).toHaveLength(1);
    expect(dayView(bare([47]), "1h", 24).days).toHaveLength(1);
    // The day had only just begun.
    expect(dayView(bare([48]).slice(0, 49), "1h", 24).days).toHaveLength(1);
  });
  // MN-DL-3 and MN-DL-1. Invariant: at every bar the chart holds the number a file reads there; yesterday's
  // levels stand over today only, and a profile is called done only when its day has ended.
  it("is what a file reads at the same bar", () => {
    fc.assert(
      fc.property(walk(150), fc.array(fc.integer({ min: 0, max: 149 }), { maxLength: 2 }), (whole, lost) => {
        const candles = whole.filter((_, i) => !lost.includes(i));
        const from = leadFor("1h");
        const view = dayView(candles, "1h", from);
        const p = book(`name = "L"\nuniverse = ["SOL"]\ntimeframe = "1h"\nplot(day_vwap())\nplot(day_sigma())\nplot(prev_day(day_poc()))\nplot(prev_day(day_value_high()))\nplot(prev_day(day_value_low()))\nplot(day_poc())\ndef on_bar():\n    go_long(stop=1)\n`);
        const read = p.script.look(tapeFor(p, candles, undefined), from, candles.length - 1, "SOL").plots.map((q) => q.values);
        expect([view.vwap, view.sigma, view.before.poc, view.before.high, view.before.low]).toEqual(read.slice(0, 5));
        for (const d of view.days) {
          const i = candles.findIndex((c) => c.time + BAR_MS["1h"] === d.to);
          expect(d.from).toBe(Math.floor((candles[i]?.time ?? 0) / DAY_MS) * DAY_MS);
          expect(d.poc).toBe(read[5]?.[i - from]);
          expect(d.done).toBe(d.to % DAY_MS === 0);
          expect(d.rows.reduce((s, r) => s + r[1], 0)).toBeGreaterThan(0);
        }
      }),
      { numRuns: runs(80) },
    );
  });
});
