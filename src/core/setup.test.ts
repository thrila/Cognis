import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { BAR_MS, type Candle, type ProgramRules, type Timeframe } from "../model/venue.js";
import { runBacktest } from "./backtest.js";
import { dayView, leadFor } from "./day-view.js";
import { defaultPolicy } from "./guardrails.js";
import { parseFile, tapeFor, type ScriptPlaybook } from "./playbook.js";
import { DAY_MS } from "./script/day.js";
import { draftOf, everyTime, levelsFor, nearest, NEAR, reachOf, wordsOf } from "./setup.js";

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

describe("the levels near a marked bar", () => {
  // MN-DL-1 and MN-DL-3. Invariant: each is the number a file reads at that bar's close, whatever came after; all
  // are within reach, nearest first, and none that a file would call near is left out.
  it("are what a file reads there, and no later bar changes them", () => {
    fc.assert(
      fc.property(walk(160), walk(160), fc.integer({ min: 145, max: 158 }), fc.constantFrom("long" as const, "short" as const), (candles, other, i, side) => {
        const got = nearest(candles, i, side, "1h");
        expect(nearest([...candles.slice(0, i + 1), ...other.slice(i + 1)], i, side, "1h")).toEqual(got);
        const bar = candles[i];
        const all = levelsFor("1h").map((l) => {
          const s = book(`name = "L"\nuniverse = ["SOL"]\ntimeframe = "1h"\nplot(${l.code})\nplot(day_sigma())\ndef on_bar():\n    go_long(stop=1)\n`);
          const [level, sigma] = s.script.look(tapeFor(s, candles, undefined), i, i, "SOL").plots.map((p) => p.values[0] ?? null);
          const off = level == null ? NaN : side === "long" ? n8(bar?.low) - level : level - n8(bar?.high);
          return { id: l.id, level, sigmas: off / (sigma ?? NaN) };
        });
        const within = all.filter((a) => Math.abs(a.sigmas) <= NEAR);
        expect(new Set(got?.map((g) => g.level))).toEqual(new Set(within.map((a) => a.id)));
        for (const g of got ?? []) {
          expect(g.price).toBe(all.find((a) => a.id === g.level)?.level);
          expect(g.held).toBe(side === "long" ? n8(bar?.close) > g.price : n8(bar?.close) < g.price);
        }
        const far = (got ?? []).map((g) => Math.abs(g.sigmas));
        expect(far).toEqual([...far].sort((a, b) => a - b));
      }),
      { numRuns: runs(40) },
    );
  });
  it("are none on a day with a hole, and none on 4h bars", () => {
    const flat = Array.from({ length: 60 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(100 + (i % 3)), low: e8(99), close: e8(100), volume: e8(1) }));
    expect(nearest(flat, 59, "long", "1h")).not.toBeNull();
    expect(nearest(flat.filter((_, i) => i !== 50), 58, "long", "1h")).toBeNull();
    expect(nearest(flat.map((c, i) => (i === 50 ? { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close } : c)), 59, "long", "1h")).toBeNull();
    expect(nearest(flat, 59, "long", "4h")).toBeNull();
    expect(levelsFor("4h")).toEqual([]);
  });
  it("sets the least reach that takes in every mark that held", () => {
    const near = (sigmas: number, held = true) => ({ level: "poc", name: "", price: 1, off: 0, sigmas, held });
    expect([reachOf([near(-0.3)]), reachOf([near(0.11), near(0.2)]), reachOf([near(0.21)]), reachOf([near(0.1), near(0.4, false)]), reachOf([near(0.5)])]).toEqual([0.05, 0.2, 0.25, 0.1, 0.5]);
  });
});

describe("a drafted file", () => {
  // Every level, side and bar length there is: a finite set, tried whole.
  it("reads, for every level, side and bar length, and says the same in words", () => {
    for (const timeframe of ["5m", "15m", "1h"] as const)
      for (const side of ["long", "short"] as const)
        for (const level of levelsFor(timeframe)) {
          const d = { symbol: "SOL", timeframe, side, level, reach: 0.15 };
          const p = book(draftOf(d));
          expect(p.script.sides).toEqual([side]);
          expect(p.script.uses.volume).toBe(true);
          expect(p.script.about).toBe(wordsOf(d));
          expect(wordsOf(d)).toContain(level.name);
          expect(wordsOf(d)).toMatch(side === "long" ? /^Buy .*dips.*above it/ : /^Sell short .*rises.*below it/);
        }
  });
  // Reference: the rule written out by hand on the levels a file reads.
  it("trades exactly where its words say", () => {
    fc.assert(
      fc.property(walk(170), fc.constantFrom(...levelsFor("1h").map((l) => l.id)), fc.constantFrom("long" as const, "short" as const), fc.constantFrom(0.05, 0.2, 0.5), (candles, id, side, reach) => {
        const level = levelsFor("1h").find((l) => l.id === id);
        if (level === undefined) throw new Error(id);
        const p = book(draftOf({ symbol: "SOL", timeframe: "1h", side, level, reach }));
        const seen = everyTime(p.script, candles, "SOL").map((t) => t.time);
        const s = book(`name = "L"\nuniverse = ["SOL"]\ntimeframe = "1h"\nplot(${level.code})\nplot(day_sigma())\ndef on_bar():\n    go_long(stop=1)\n`);
        const [at, sigma] = s.script.look(tapeFor(s, candles, undefined), 0, candles.length - 1, "SOL").plots.map((q) => q.values);
        const want = candles.flatMap((c, i) => {
          const [l, d] = [at?.[i] ?? null, sigma?.[i] ?? null];
          if (i < p.script.need || i === candles.length - 1 || l === null || d === null || (level.today && Math.floor(c.time / 3_600_000) % 24 < 2)) return [];
          return (side === "long" ? n8(c.low) <= l + reach * d && n8(c.close) > l : n8(c.high) >= l - reach * d && n8(c.close) < l) ? [c.time] : [];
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
      fc.property(walk(260, "1h", 0.006), fc.constantFrom("long" as const, "short" as const), fc.constantFrom("vwap", "prev_poc", "vwap-1", "vwap+1"), (candles, side, id) => {
        const level = levelsFor("1h").find((l) => l.id === id);
        if (level === undefined) throw new Error(id);
        const p = book(draftOf({ symbol: "SOL", timeframe: "1h", side, level, reach: 0.2 }));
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
