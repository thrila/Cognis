import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runs } from "../../test/runs.js";
import { beforeSeal } from "../core/proof.js";
import { readScript } from "../core/script/script.js";
import { appError, fail, ok } from "../model/errors.js";
import type { Candle } from "../model/venue.js";
import { ReadSetupInput, SetupService } from "./setups.js";

// SPEC.md "Day levels, and a strategy from a marked chart": what a person or their agent is told.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = 20_000 * DAY;
const e8 = (v: number): bigint => BigInt(Math.round(v * 1e8));
/** Ten days that go round 100 once a day, so the bands are reached and left again. */
const DAYS = 10;
const candles: Candle[] = Array.from({ length: DAYS * 24 }, (_, i) => {
  const mid = (k: number): number => 100 + 2 * Math.sin((k / 24) * 2 * Math.PI) + 0.7 * Math.sin(k * 1.7);
  const [open, close] = [mid(i), mid(i + 1)];
  return { time: T0 + i * HOUR, open: e8(open), high: e8(Math.max(open, close) + 0.3), low: e8(Math.min(open, close) - 0.3), close: e8(close), volume: e8(1 + (i % 5)) };
});
const service = (bars: readonly Candle[] = candles) => new SetupService({ bars: () => Promise.resolve(ok([{ symbol: "SOL", maxLeverage: 20, candles: bars }])) });
const Near = z.object({ level: z.string(), price: z.number(), distance: z.number(), unit: z.string(), did: z.array(z.string()) });
const Tally = z.object({ times: z.number(), won: z.number(), lost: z.number(), not_ended: z.number(), added_up_pct: z.number() });
const View = z.object({
  marks: z.array(z.object({ time: z.number(), unclear: z.string().optional(), says: z.string().optional(), near: z.array(Near).optional() })),
  levels: z.array(z.object({ level: z.string(), marks: z.number(), distance: z.number(), unit: z.string() })),
  next: z.string(),
  rule: z.string().optional(),
  draft: z.object({ source: z.string() }).optional(),
  true_on_marks: z.array(z.object({ time: z.number(), true: z.boolean(), counted: z.boolean() })).optional(),
  every_time: Tally.extend({ from: z.number(), to: z.number(), outside_marked_days: Tally, rows: z.array(z.tuple([z.number(), z.number(), z.number().nullable(), z.number().nullable()])) }).optional(),
  seen_days: z.array(z.string()).optional(),
  sealed_from: z.number().nullable().optional(),
  note: z.string().optional(),
});
const ask = async (over: object, s = service()) => s.read(ReadSetupInput.parse({ symbol: "SOL", timeframe: "1h", ...over }));
const see = async (over: object, s = service()) => {
  const r = await ask(over, s);
  if (!r.ok) throw new Error(r.error.message);
  return View.parse(r.value);
};
/** Marks whose nearest level held, so that a rule can be drafted from them. */
const good = async (side: "long" | "short", from: number, to: number) => {
  for (let i = from; i < to; i += 1) {
    const marks = [{ time: T0 + i * HOUR, side }];
    const v = await see({ marks });
    if (v.levels[0] !== undefined) return { marks, level: v.levels[0].level };
  }
  throw new Error("no mark held a level");
};

describe("reading marked bars", () => {
  it("says which levels were near, and asks for the choice", async () => {
    const { marks } = await good("long", 60, 120);
    // Anywhere inside the bar is that bar.
    const v = await see({ marks: marks.map((m) => ({ ...m, time: m.time + 1_234_567 })) });
    expect(v.marks[0]?.time).toBe(marks[0]?.time);
    expect(v.marks[0]?.near?.length).toBeGreaterThan(0);
    expect(v.marks[0]?.says).toMatch(/^Nearest: the .* (σ|ATR) from the wick\.$/);
    expect(v.next).toMatch(/ask which one they meant/);
    expect(v.draft).toBeUndefined();
    expect(v.every_time).toBeUndefined();
  });
  it("puts the level most marks share first", async () => {
    const v = await see({ marks: Array.from({ length: 10 }, (_, i) => ({ time: T0 + (70 + i * 7) * HOUR, side: "long" })) });
    const order = v.levels.map((l) => [-l.marks, l.distance]);
    expect(order).toEqual([...order].sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0)));
    expect(v.levels.length).toBeGreaterThan(1);
  });
  // MN-DL-4: a reading that does not fit the stored prices is asked about, never guessed.
  it("MN-DL-4: asks about a mark it cannot place, and drafts nothing from it", async () => {
    const { marks, level } = await good("long", 60, 120);
    const [m] = marks;
    if (m === undefined) throw new Error("no mark");
    for (const [bad, says] of [
      [{ ...m, price: 250 }, /not at 250: check the market, the date and the chart's time zone/],
      [{ ...m, time: T0 - DAY }, /there is no closed 1h bar of SOL/],
      [{ ...m, time: T0 + DAYS * DAY }, /there is no closed 1h bar of SOL/],
    ] as const) {
      const v = await see({ marks: [m, bad] });
      expect(v.marks[1]?.unclear).toMatch(says);
      expect(v.next).toMatch(/Do not guess/);
      expect(await ask({ marks: [m, bad], level })).toMatchObject({ ok: false, error: { code: "conflict", path: "marks" } });
    }
    const near = Number(candles[(m.time - T0) / HOUR]?.low) / 1e8;
    expect((await see({ marks: [{ ...m, price: near * 0.999 }] })).marks[0]?.unclear).toBeUndefined();
    expect((await see({ marks: [{ ...m, price: near * 0.997 }] })).marks[0]?.unclear).toBeDefined();
    // MN-DL-2: a day with a hole has no levels to match.
    const hole = service(candles.filter((c) => c.time !== m.time - HOUR));
    expect((await see({ marks }, hole)).marks[0]?.near?.some((x) => x.unit === "σ")).toBe(false);
  });
  it("says when nothing was near", async () => {
    const flat = candles.map((c, i): Candle => (i === 100 ? { ...c, open: e8(140), high: e8(141), low: e8(139), close: e8(140) } : c));
    const v = await see({ marks: [{ time: T0 + 100 * HOUR, side: "short" }] }, service(flat));
    expect(v.levels).toEqual([]);
    expect(v.marks[0]?.near?.every((x) => !x.did.includes("bounce"))).toBe(true);
    expect(v.next).toMatch(/would be a guess/);
  });
  it("drafts one way at a time, and only from a level a mark held", async () => {
    const { marks, level } = await good("long", 60, 120);
    expect(await ask({ marks: [...marks, { time: T0 + 80 * HOUR, side: "short" }], level })).toMatchObject({ ok: false, error: { path: "marks", message: "one rule trades one way" } });
    const v = await see({ marks });
    const not = ["vwap-3", "vwap+3", "naked_poc", "prev_value_high"].find((l) => !v.levels.some((x) => x.level === l));
    expect(await ask({ marks, level: not })).toMatchObject({ ok: false, error: { code: "conflict", path: "level" } });
    expect(ReadSetupInput.safeParse({ symbol: "SOL", marks, level: "made up" }).success).toBe(false);
    expect(ReadSetupInput.safeParse({ symbol: "SOL", marks: [] }).success).toBe(false);
  });
  it("takes a line of the person's own, and refuses one that does not read", async () => {
    const marks = [{ time: T0 + 100 * HOUR, side: "long" }];
    const first = await see({ marks, line: "sma(low, 1) - 0.01" });
    expect(first.levels).toMatchObject([{ level: "own", marks: 1, unit: "ATR" }]);
    expect(first.draft?.source).toContain("level = sma(low, 1) - 0.01");
    expect(first.every_time?.times).toBeGreaterThan(0);
    expect(await ask({ marks, line: "wizard(close, 3)" })).toMatchObject({ ok: false, error: { code: "invalid_input", path: "line" } });
    expect(await ask({ marks, line: "highest(high, 50) * 2" })).toMatchObject({ ok: false, error: { code: "conflict", path: "line" } });
    expect(await ask({ marks, line: "ema(close, 5)", level: "vwap" })).toMatchObject({ ok: false, error: { path: "line" } });
    for (const line of ["close\ngo_long(stop=1)", 'close"""', "close # x", ""]) expect(ReadSetupInput.safeParse({ symbol: "SOL", marks, line }).success).toBe(false);
  });
  it("writes the exits and the way that were asked for", async () => {
    for (let i = 60; i < 200; i += 1) {
      const marks = [{ time: T0 + i * HOUR, side: "short" }];
      const level = (await see({ marks, way: "break" })).levels[0]?.level;
      if (level === undefined) continue;
      const v = await see({ marks, way: "break", level, room: 1, reward: 3, hold: 5 });
      expect(v.rule).toMatch(/closes below the .*, after one that did not\..*Target 3 times the stop\. Out after 5 hours\.$/);
      expect(v.draft?.source).toContain("hold=5");
      return;
    }
    throw new Error("nothing broke a line");
  });
  it("passes on why there are no bars", async () => {
    const s = new SetupService({ bars: () => Promise.resolve(fail(appError("conflict", "volumes are still being collected"))) });
    expect(await ask({ marks: [{ time: T0, side: "long" }] }, s)).toMatchObject({ ok: false, error: { message: "volumes are still being collected" } });
  });
});

describe("a rule from marked bars", () => {
  // MN-DL-5. Invariant: whatever is marked, the answer holds every time the file was true before the sealed
  // bars, the losses first when there are more, the counts add up, and the marked days are named and left out
  // of the second count.
  it("MN-DL-5: never comes without every other time", async () => {
    let drafted = 0;
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 48, max: DAYS * 24 - 1 }), fc.constantFrom("long", "short"), async (i, side) => {
        const marks = [{ time: T0 + i * HOUR, side }];
        const first = await see({ marks });
        const level = first.levels[0]?.level;
        if (level === undefined) return;
        drafted += 1;
        const v = await see({ marks, level });
        const [e, source] = [v.every_time, v.draft?.source ?? ""];
        if (e === undefined) throw new Error("a rule without its other times");
        const open = beforeSeal([{ candles }])[0]?.candles ?? [];
        expect([e.from, e.to, v.sealed_from]).toEqual([open[0]?.time, (open.at(-1)?.time ?? 0) + HOUR, candles[open.length]?.time]);
        expect(e.rows.every((r) => r[0] < e.to)).toBe(true);
        expect([e.rows.length, e.won + e.lost + e.not_ended]).toEqual([e.times, e.times]);
        expect([e.rows.filter((r) => (r[3] ?? -1) > 0).length, e.rows.filter((r) => r[3] !== null && r[3] <= 0).length]).toEqual([e.won, e.lost]);
        expect(e.added_up_pct).toBeCloseTo(e.rows.reduce((s, r) => s + (r[3] ?? 0), 0), 2);
        const kinds = e.rows.map((r) => (r[3] === null ? 2 : r[3] > 0 === e.lost > e.won ? 1 : 0));
        expect(kinds).toEqual([...kinds].sort((a, b) => a - b));
        const day = new Date(T0 + i * HOUR).toISOString().slice(0, 10);
        expect(v.seen_days).toEqual([day]);
        expect(v.note).toContain(day);
        expect(e.outside_marked_days.times).toBe(e.rows.filter((r) => new Date(r[0]).toISOString().slice(0, 10) !== day).length);
        expect(readScript(source).ok).toBe(true);
        expect(source).toContain(v.rule ?? "?");
        expect(v.next).toMatch(/only after they say yes/);
        // The rule takes in the bar it was made from, unless the day had only begun.
        const early = i % 24 < 2 && /^(vwap|poc|value)/.test(level);
        // The longest line looks back over 200 bars, and more to settle.
        if (!early && i >= 144 && level !== "ema200") expect(v.true_on_marks).toMatchObject([{ true: true }]);
        if (i >= open.length) expect(v.true_on_marks?.[0]?.counted).toBe(false);
      }),
      { numRuns: runs(80) },
    );
    expect(drafted).toBeGreaterThan(5);
  });
});
