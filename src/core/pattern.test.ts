import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BAR_MS, type Candle } from "../model/venue.js";
import { aimOf, assure, CATCH_UP, hits, lastClosed, MIN_TIMES, needOf, Pattern, toTell, wordsOf } from "./pattern.js";
import { Tape } from "./script/tape.js";

const H = BAR_MS["1h"];
/** Bars from closes: each opens at the last close. */
const fromCloses = (closes: readonly number[], first = 0): Candle[] =>
  closes.map((c, i) => {
    const o = closes[i - 1] ?? c;
    const at = (v: number): bigint => BigInt(Math.round(v * 1e8));
    return { time: first + i * H, open: at(o), high: at(Math.max(o, c)), low: at(Math.min(o, c)), close: at(c) };
  });
const p = (v: unknown): Pattern => Pattern.parse(v);
const found = (pattern: Pattern, closes: readonly number[]): number[] => {
  const t = new Tape(fromCloses(closes));
  return closes.flatMap((_, i) => (hits(pattern, t, i) ? [i] : []));
};
const flat = (n: number, v = 100): number[] => Array.from({ length: n }, () => v);
const wave = (n: number): number[] => Array.from({ length: n }, (_, i) => 100 + (i % 2 === 0 ? 0 : 0.5));

describe("a market pattern", () => {
  it("is told on the bar it becomes true, and not while it stays true", () => {
    expect(found(p({ kind: "breakout", length: 5 }), [...wave(20), 101, 102, 103, 100, 99])).toEqual([20]);
    expect(found(p({ kind: "breakout", side: "down", length: 5 }), [...wave(20), 99, 98])).toEqual([20]);
    expect(found(p({ kind: "price", level: 105 }), [100, 104, 105, 106, 104, 107])).toEqual([2, 5]);
    expect(found(p({ kind: "price", side: "down", level: 105 }), [110, 105, 104, 106, 105])).toEqual([1, 4]);
    expect(found(p({ kind: "big_move", size: 3 }), [...wave(20), 110, 110.5, 100])).toEqual([20, 22]);
    expect(found(p({ kind: "big_move", side: "up", size: 3 }), [...wave(20), 110, 110.5, 60])).toEqual([20]);
    expect(found(p({ kind: "big_move", side: "down", size: 3 }), [...wave(20), 90, 90.5])).toEqual([20]);
    expect(found(p({ kind: "trend_cross", fast: 3, slow: 5 }), [...Array.from({ length: 20 }, (_, i) => 100 - i), 100, 120])).toEqual([20]);
    expect(found(p({ kind: "trend_cross", side: "down", fast: 3, slow: 5 }), [...Array.from({ length: 20 }, (_, i) => 100 + i), 90, 80])).toEqual([20]);
    expect(found(p({ kind: "stretched", level: 70 }), [...wave(20), 105, 110, 115])).toEqual([20]);
    expect(found(p({ kind: "stretched", side: "down", level: 70 }), [...wave(20), 95, 90])).toEqual([20]);
    expect(found(p({ kind: "engulfing" }), [100, 101, 100, 102, 103])).toEqual([3]);
    expect(found(p({ kind: "engulfing", side: "down" }), [100, 99, 100, 98, 97])).toEqual([3]);
    // Calmer than any of the last 30 widths: only where the swings shrink.
    const calm = found(p({ kind: "squeeze", length: 30 }), [...Array.from({ length: 80 }, (_, i) => 100 + (i % 2) * 2), ...Array.from({ length: 4 }, () => 100)]);
    expect(calm).toEqual([81, 83]);
  });

  it("asks for as many bars as it reads, and says what it is", () => {
    const all = [{ kind: "breakout", length: 7 }, { kind: "trend_cross", fast: 4, slow: 9 }, { kind: "big_move" }, { kind: "squeeze", length: 40 }, { kind: "stretched" }, { kind: "engulfing" }, { kind: "price", level: 3 }].map(p);
    expect(all.map(needOf)).toEqual([9, 28, 16, 61, 16, 2, 1]);
    expect(all.map(aimOf)).toEqual(["up", "up", "far", "far", "down", "up", "up"]);
    expect(aimOf(p({ kind: "stretched", side: "down" }))).toBe("up");
    expect(all.map(wordsOf)).toEqual(["closed above its 7-bar high", "4-bar average crossed above the 9-bar one", "moved 2.5 times its usual range in one bar", "is the calmest it has been in 40 bars", "RSI rose past 70", "made a rising bar that covers the one before", "closed at or above 3"]);
    expect([{ kind: "breakout", side: "down" }, { kind: "trend_cross", side: "down" }, { kind: "big_move", side: "up" }, { kind: "big_move", side: "down" }, { kind: "stretched", side: "down" }, { kind: "engulfing", side: "down" }, { kind: "price", side: "down", level: 0.5 }].map((x) => wordsOf(p(x)))).toEqual(["closed below its 20-bar low", "20-bar average crossed below the 50-bar one", "rose 2.5 times its usual range in one bar", "fell 2.5 times its usual range in one bar", "RSI fell past 30", "made a falling bar that covers the one before", "closed at or below 0.5"]);
    expect(Pattern.safeParse({ kind: "trend_cross", fast: 50, slow: 50 }).success).toBe(false);
    expect(Pattern.safeParse({ kind: "price", level: 0 }).success).toBe(false);
    expect(Pattern.safeParse({ kind: "breakout", length: 20, extra: 1 }).success).toBe(false);
  });

  const closes = fc.array(fc.double({ min: 0.01, max: 1e6, noNaN: true }), { minLength: 1, maxLength: 160 });
  const some = fc.constantFrom(...[{ kind: "breakout", length: 5 }, { kind: "breakout", side: "down", length: 9 }, { kind: "trend_cross", fast: 3, slow: 6 }, { kind: "big_move", size: 1 }, { kind: "squeeze", length: 30 }, { kind: "stretched", level: 60 }, { kind: "engulfing" }, { kind: "price", level: 1000 }].map(p));

  // Invariant (MN-AL-1, no look-ahead): what a pattern says of a bar is the same whether or not
  // later bars are there, and with older history cut to what it needs.
  it("reads only the bars it says it needs", () => {
    fc.assert(
      fc.property(some, closes, fc.nat(159), (pattern, cs, pick) => {
        const i = pick % cs.length;
        const bars = fromCloses(cs);
        const whole = hits(pattern, new Tape(bars), i);
        expect(hits(pattern, new Tape(bars.slice(0, i + 1)), i)).toBe(whole);
        const from = Math.max(0, i - needOf(pattern));
        if (from > 0) expect(hits(pattern, new Tape(bars.slice(from, i + 1)), i - from)).toBe(whole);
      }),
      { numRuns: 600 },
    );
  });

  // Reference model: the bar to tell of, written from the spec as a filter over every bar.
  it("tells of the newest closed hit it has not judged, outside the cooldown and the look-back", () => {
    fc.assert(
      fc.property(some, closes, fc.integer({ min: -5, max: 170 }), fc.integer({ min: 0, max: 170 }), fc.integer({ min: 0, max: 170 * H }), (pattern, cs, checked, quiet, now) => {
        const bars = fromCloses(cs);
        const t = new Tape(bars);
        const want = bars.flatMap((b, i) => (hits(pattern, t, i) && b.time + H <= now && b.time > checked * H && b.time >= quiet * H && b.time > lastClosed(now, "1h") - CATCH_UP * H ? [i] : [])).at(-1) ?? null;
        expect(toTell(pattern, t, checked * H, quiet * H, now, "1h")).toBe(want);
      }),
      { numRuns: 800 },
    );
  });
});

describe("how sure a pattern is", () => {
  // Reference: count the outcomes in the plainest way, from the words of the spec.
  it("counts outcomes that do not overlap, against what price does anyway", () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 1, max: 1000, noNaN: true }), { minLength: 3, maxLength: 200 }), fc.integer({ min: 1, max: 12 }), fc.constantFrom("up", "down"), (cs, after, side) => {
        const pattern = p({ kind: "engulfing", side });
        const bars = fromCloses(cs);
        const t = new Tape(bars);
        const a = assure(pattern, t, after);
        const c = bars.map((b) => Number(b.close) / 1e8);
        const went = (i: number): boolean => (side === "up" ? (c[i + after] ?? NaN) > (c[i] ?? NaN) : (c[i + after] ?? NaN) < (c[i] ?? NaN));
        const whole = c.map((_, i) => i).filter((i) => i >= 2 && i + after < c.length);
        const mine: number[] = [];
        for (const i of whole) if (hits(pattern, t, i) && i >= (mine.at(-1) ?? -Infinity) + after) mine.push(i);
        expect(a.times).toBe(mine.length);
        expect(a.worked).toBe(mine.filter(went).length);
        expect(a.usual).toBeCloseTo(whole.length === 0 ? 0 : whole.filter(went).length / whole.length, 12);
        expect(a.at).toEqual(c.map((_, i) => i).filter((i) => hits(pattern, t, i)));
        if (a.share !== null && a.low !== null && a.high !== null) {
          expect(a.low).toBeLessThanOrEqual(a.share + 1e-9);
          expect(a.high).toBeGreaterThanOrEqual(a.share - 1e-9);
        } else expect(a.times).toBe(0);
        if (a.times < MIN_TIMES) expect(a.verdict).toBe("too_few");
      }),
      { numRuns: 400 },
    );
  });

  const build = (after: "rise" | "fall" | "mixed"): number[] => {
    const out: number[] = [100];
    // Forty times: a dip and a covering bar, then twelve bars one way, then back over a long drift.
    for (let k = 0; k < 40; k += 1) {
      const v = 100;
      const dir = after === "rise" ? 1 : after === "fall" ? -1 : k % 2 === 0 ? 1 : -1;
      out.push(v, v - 0.1, v + 0.1, ...Array.from({ length: 12 }, (_, i) => v + 0.1 + dir * (i + 1) * 0.05));
      out.push(...Array.from({ length: 24 }, (_, i) => v + 0.1 + dir * (23 - i) * 0.025));
    }
    return out;
  };
  it("says better, worse or usual only with enough times and a wide enough gap", () => {
    const of = (cs: number[]) => assure(p({ kind: "engulfing" }), new Tape(fromCloses(cs)));
    const up = of(build("rise"));
    expect(up.times).toBeGreaterThanOrEqual(40);
    expect([up.verdict, up.share]).toEqual(["better", 1]);
    expect(up.move).toBeGreaterThan(0);
    expect(of(build("fall")).verdict).toBe("worse");
    expect(of(build("mixed")).verdict).toBe("usual");
    expect(of(build("rise").slice(0, 39 * 10)).verdict).toBe("too_few");
    expect(of(flat(50))).toMatchObject({ times: 0, share: null, z: null, verdict: "too_few" });
    // Two of four, by hand: Wilson's 95% range is 15% to 85%.
    const few = of(build("mixed").slice(0, 39 * 4 + 1));
    expect([few.times, few.worked]).toEqual([4, 2]);
    expect(few.low).toBeCloseTo(0.15, 2);
    expect(few.high).toBeCloseTo(0.85, 2);
  });
  it("judges a squeeze by how far price went, either way", () => {
    const cs = [...Array.from({ length: 200 }, (_, i) => 100 + (i % 2)), ...flat(3, 100), ...flat(20, 130)];
    const a = assure(p({ kind: "squeeze", length: 30 }), new Tape(fromCloses(cs)));
    expect([a.times, a.worked]).toEqual([1, 1]);
  });
});

describe("a pattern to its edges", () => {
  // Exhaustive over two bars with bodies from 1 to 4: 256 pairs, both ways.
  it("an engulfing body covers all of the one before, the other way", () => {
    const vs = [1, 2, 3, 4];
    for (const side of ["up", "down"] as const)
      for (const po of vs) for (const pc of vs) for (const o of vs) for (const c of vs) {
        const bar = (open: number, close: number, i: number): Candle => ({ time: i * H, open: BigInt(open) * 100_000_000n, close: BigInt(close) * 100_000_000n, high: 900_000_000n, low: 1n });
        // The first bar has no body, so the second can never engulf it.
        const t = new Tape([bar(2, 2, 0), bar(po, pc, 1), bar(o, c, 2)]);
        const other = side === "up" ? pc < po && c > o : pc > po && c < o;
        const covers = Math.min(o, c) <= Math.min(po, pc) && Math.max(o, c) >= Math.max(po, pc);
        expect(hits(p({ kind: "engulfing", side }), t, 2), `${side} ${String([po, pc, o, c])}`).toBe(other && covers);
      }
  });
  // The likely range is the values p for which the share seen is 1.96 standard errors away (Wilson).
  it("gives the range its own definition gives, and the plain average move", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 90, max: 110 }), { minLength: 20, maxLength: 200 }), (cs) => {
        const pattern = p({ kind: "price", level: 100 });
        const a = assure(pattern, new Tape(fromCloses(cs)), 3);
        if (a.share === null || a.low === null || a.high === null || a.z === null) return;
        for (const edge of [a.low, a.high]) if (edge > 1e-9 && edge < 1 - 1e-9) expect((a.share - edge) ** 2).toBeCloseTo((1.96 ** 2 * edge * (1 - edge)) / a.times, 9);
        expect(a.low <= a.share && a.share <= a.high).toBe(true);
        expect(a.z * Math.sqrt((a.usual * (1 - a.usual)) / a.times)).toBeCloseTo(a.usual === 0 || a.usual === 1 ? 0 : a.share - a.usual, 9);
        let [free, sum, n] = [0, 0, 0];
        for (const i of a.at) if (i >= free && i + 3 < cs.length) { free = i + 3; n += 1; sum += ((cs[i + 3] ?? 0) / (cs[i] ?? 1) - 1) * 100; }
        expect(n).toBe(a.times);
        expect(a.move).toBeCloseTo(sum / n, 9);
      }),
    );
  });
  // Found by the property above (seed -277335746): no match worked, and rounding left the bottom of the range just over 0.
  it("keeps the share seen inside its range when no match worked", () => {
    const cs = [...Array.from({ length: 8 }, () => [90, 100, 90]).flat(), 90, 100, 90, 90, 90, 90, 100, 90, 90, 90, 100, 90, 90, 90, 90, 90];
    const a = assure(p({ kind: "price", level: 100 }), new Tape(fromCloses(cs)), 3);
    expect([a.share, a.low]).toEqual([0, 0]);
  });
  it("keeps to the sizes it allows", () => {
    const takes = (v: object): boolean => Pattern.safeParse(v).success;
    expect([4, 5, 200, 201, 7.5].map((length) => takes({ kind: "breakout", length }))).toEqual([false, true, true, false, false]);
    expect([[2, 50], [3, 50], [50, 50], [60, 61], [61, 80], [3, 4], [3, 150], [3, 151]].map(([fast, slow]) => takes({ kind: "trend_cross", fast, slow }))).toEqual([false, true, false, true, false, false, true, false]);
    const said = Pattern.safeParse({ kind: "trend_cross", fast: 50, slow: 50 });
    expect(said.error?.issues[0]).toMatchObject({ path: ["fast"], message: "the fast average must be shorter than the slow one" });
    expect([0.9, 1, 20, 20.1].map((size) => takes({ kind: "big_move", size }))).toEqual([false, true, true, false]);
    expect([29, 30, 200, 201].map((length) => takes({ kind: "squeeze", length }))).toEqual([false, true, true, false]);
    expect([54, 55, 95, 96].map((level) => takes({ kind: "stretched", level }))).toEqual([false, true, true, false]);
    expect([0, 1e-9, 1e9, 1e9 + 1].map((level) => takes({ kind: "price", level }))).toEqual([false, true, true, false]);
  });
});
