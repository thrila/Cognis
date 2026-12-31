import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { BAR_MS, type Candle, type ProgramRules, type Timeframe } from "../model/venue.js";
import { runBacktest } from "./backtest.js";
import { dayView, hasDays, leadFor } from "./day-view.js";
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
          // No spread yet, as on a day's first bar: no distance to give, so the line is not offered.
          if (now === null || u === null || u === 0) return [];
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
  // Found by the property above on 2026-12-31, seed 2091892295.
  it("offers no line of the day on its first bar, which has no spread to measure by", () => {
    const flat = Array.from({ length: 241 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(100), low: e8(100), close: e8(100), volume: e8(0.01) }));
    const jump = flat.map((c, i): Candle => (i === 240 ? { ...c, high: e8(102), close: e8(101) } : c));
    expect(nearest(jump, 240, "long", "1h").filter((n) => n.level.startsWith("vwap"))).toEqual([]);
  });
  it("takes any line of the language", () => {
    const flat = Array.from({ length: 60 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(101), low: e8(99), close: e8(100.5), volume: e8(1) }));
    expect(nearest(flat, 59, "long", "1h", ownLine("sma(low, 34)")).find((n) => n.level === "own")).toMatchObject({ price: 99, did: ["bounce"] });
    expect(nearest(flat, 59, "long", "1h", ownLine("sma(low, 34) * 2")).some((n) => n.level === "own")).toBe(false);
  });
  it("knows a bar that broke a line from one that came back to it, by hand", () => {
    // Twenty bars of 99 to 101 closing at 100, then one that ends beyond them all.
    const flat = Array.from({ length: 60 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(101), low: e8(99), close: e8(100), volume: e8(1) }));
    const then = (low: number, high: number, close: number): Candle[] => [...flat, { time: T0 + 60 * BAR_MS["1h"], open: e8(100), high: e8(high), low: e8(low), close: e8(close), volume: e8(1) }];
    const did = (bars: readonly Candle[], side: "long" | "short", id: string) => nearest(bars, 60, side, "1h").find((n) => n.level === id)?.did;
    expect(did(then(100, 110, 109), "long", "high20")).toEqual(["bounce", "break"]);
    expect(did(then(91, 100, 92), "short", "low20")).toEqual(["bounce", "break"]);
    // It closed where the line stands: neither.
    expect(did(then(100, 110, 101), "long", "high20")).toEqual([]);
    // The bar before had closed above already, so nothing was broken: it held, or is too far to say.
    const above = (low: number): Candle[] => [...then(100, 110, 109), { time: T0 + 61 * BAR_MS["1h"], open: e8(109), high: e8(112), low: e8(low), close: e8(111), volume: e8(1) }];
    const last = (low: number) => nearest(above(low), 61, "long", "1h", ownLine("sma(low, 34) + 5")).find((n) => n.level === "own")?.did;
    expect(last(104)).toEqual(["bounce"]);
    expect(last(108)).toBeUndefined();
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
  // Word for word: this is what the person says yes to (MN-DL-4).
  it("is written like this", () => {
    const poc = levelsFor("1h").find((l) => l.id === "poc");
    if (poc === undefined) throw new Error("poc");
    expect(draftOf({ symbol: "BTC", timeframe: "1h", side: "long", level: poc, way: "bounce", reach: 0.15, exits: { room: 0.5, reward: 1.5, hold: 24 } })).toMatchInlineSnapshot(`
      """"Buy BTC when a 1h bar dips to within 0.15σ of the day's most-traded price so far, or through it, and closes back above it. From 02:00 UTC, once the day has something behind it. Stop 0.5σ past the wick. Target 1.5 times the stop. Out after 1 day."""

      name = "BTC off the day's POC"
      universe = ["BTC"]
      timeframe = "1h"

      reach = param(0.15, min=0, max=1, step=0.05, label="How near counts, in σ")
      room = param(0.5, min=0, max=3, step=0.1, label="Stop past the wick, in σ")
      reward = param(1.5, min=0.5, max=5, step=0.1, label="Target, times the stop")

      level = day_poc()
      unit = day_sigma()
      plot(level, label="The line")


      def on_bar():
          ready = signal("held the line", low <= level + reach * unit and close > level)
          if hour >= 2 and ready:
              stop = max(0.1, min(15, pct(close - low + room * unit)))
              go_long(stop=stop, target=min(75, stop * reward), hold=24)
      "
    `);
    expect(draftOf({ symbol: "SOL", timeframe: "4h", side: "short", level: ownLine("sma(close, 34)"), way: "break", reach: 0.15, exits: { room: 1, reward: 2, hold: 3 } })).toMatchInlineSnapshot(`
      """"Sell short SOL when a 4h bar closes below the line sma(close, 34), after one that did not. Stop 1 ATR past the wick. Target 2 times the stop. Out after 12 hours."""

      name = "SOL through the chosen line"
      universe = ["SOL"]
      timeframe = "4h"

      room = param(1, min=0, max=3, step=0.1, label="Stop past the wick, in ATR")
      reward = param(2, min=0.5, max=5, step=0.1, label="Target, times the stop")

      level = sma(close, 34)
      unit = atr(14)
      plot(level, label="The line")


      def on_bar():
          ready = signal("broke the line", close < level and close[1] >= level[1])
          if ready:
              stop = max(0.1, min(15, pct(high - close + room * unit)))
              go_short(stop=stop, target=min(75, stop * reward), hold=3)
      "
    `);
    const under = draftOf({ symbol: "SOL", timeframe: "1h", side: "short", level: poc, way: "bounce", reach: 0.05, exits: EXITS });
    expect(under).toContain('name = "SOL under the day\'s POC"');
    expect(levelsFor("15m").map((l) => `${l.id} | ${l.code} | ${l.name} | ${l.short}`)).toMatchInlineSnapshot(`
      [
        "vwap-3 | day_vwap(-3) | −3σ band of the day's VWAP | −3σ band",
        "vwap-2 | day_vwap(-2) | −2σ band of the day's VWAP | −2σ band",
        "vwap-1 | day_vwap(-1) | −1σ band of the day's VWAP | −1σ band",
        "vwap | day_vwap() | day's VWAP | VWAP",
        "vwap+1 | day_vwap(1) | +1σ band of the day's VWAP | +1σ band",
        "vwap+2 | day_vwap(2) | +2σ band of the day's VWAP | +2σ band",
        "vwap+3 | day_vwap(3) | +3σ band of the day's VWAP | +3σ band",
        "poc | day_poc() | day's most-traded price so far | day's POC",
        "value_high | day_value_high() | top of the day's value area so far | day's value high",
        "value_low | day_value_low() | bottom of the day's value area so far | day's value low",
        "prev_vwap | prev_day(day_vwap()) | closing VWAP of the day before | last VWAP",
        "prev_poc | prev_day(day_poc()) | most-traded price of the day before | last POC",
        "prev_value_high | prev_day(day_value_high()) | top of the value area of the day before | last value high",
        "prev_value_low | prev_day(day_value_low()) | bottom of the value area of the day before | last value low",
        "naked_poc | naked_poc(5) | nearest most-traded price of the last 5 days not touched since | untouched POC",
        "ema20 | ema(close, 20) | 20-bar moving average | 20 EMA",
        "ema50 | ema(close, 50) | 50-bar moving average | 50 EMA",
        "ema200 | ema(close, 200) | 200-bar moving average | 200 EMA",
        "high20 | highest(high, 20)[1] | high of the last 20 bars | 20-bar high",
        "low20 | lowest(low, 20)[1] | low of the last 20 bars | 20-bar low",
        "high55 | highest(high, 55)[1] | high of the last 55 bars | 55-bar high",
        "low55 | lowest(low, 55)[1] | low of the last 55 bars | 55-bar low",
      ]
    `);
    expect(levelsFor("5m").find((l) => l.id === "naked_poc")?.name).toBe("nearest most-traded price of the last day not touched since");
    expect(ownLine("vwap(20)")).toMatchObject({ name: "line vwap(20)", short: "chosen line", today: false });
    // Said to the wick: the stop is past the end the price came from.
    expect(under).toContain("pct(high - close + room * unit)");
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
  it("is out at the open when the price jumps past the stop, and at a target or stop it only touches", () => {
    const at = (i: number, open: number, high = open, low = open): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(open), high: e8(high), low: e8(low), close: e8(open), volume: e8(1) });
    const out = (side: "long" | "short", ends: string, after: (entry: bigint) => Candle) => {
      const p = book(`name = "J"\nuniverse = ["SOL"]\ntimeframe = "1h"\ndef on_bar():\n    if hour == 3:\n        go_${side}(${ends})\n`);
      const calm = Array.from({ length: 6 }, (_, i) => at(i, 100));
      const entry = everyTime(p.script, calm, "SOL")[0]?.entry ?? 0n;
      return { entry, exit: n8(everyTime(p.script, [...calm, after(entry)], "SOL")[0]?.exit ?? undefined) };
    };
    // Slippage is 5 bps, against the trade.
    expect(out("long", "stop=1", () => at(6, 90)).exit).toBeCloseTo(90 * 0.9995, 4);
    expect(out("short", "stop=1", () => at(6, 110)).exit).toBeCloseTo(110 * 1.0005, 4);
    const touch = (entry: bigint, by: number): bigint => (entry * BigInt(10_000 + by)) / 10_000n;
    const only = (entry: bigint, by: number): Candle => ({ ...at(6, 100), high: by > 0 ? touch(entry, by) : e8(100), low: by < 0 ? touch(entry, by) : e8(100) });
    for (const [side, ends, by] of [["long", "stop=1", -100], ["short", "stop=1", 100], ["long", "stop=9, target=1", 100], ["short", "stop=9, target=1", -100]] as const) {
      const t = out(side, ends, (entry) => only(entry, by));
      expect(t.exit, `${side} ${ends}`).toBeCloseTo(n8(touch(t.entry, by)) * (side === "long" ? 0.9995 : 1.0005), 4);
    }
  });
});

describe("what a chart draws", () => {
  it("keeps today's profile while the newest bar has no volume yet, and shows none for a day with a hole", () => {
    const bars = Array.from({ length: 60 }, (_, i): Candle => ({ time: T0 + i * BAR_MS["1h"], open: e8(100), high: e8(100 + (i % 3)), low: e8(99), close: e8(100), volume: e8(1) }));
    const bare = (gone: readonly number[]): Candle[] => bars.map((c, i) => (gone.includes(i) ? { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close } : c));
    // Two days to read before the first bar shown, and none on bars too long to share a day out.
    expect([leadFor("5m"), leadFor("15m"), leadFor("1h")]).toEqual([576, 192, 48]);
    expect((["5m", "15m", "1h", "4h"] as const).map(hasDays)).toEqual([true, true, true, false]);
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
