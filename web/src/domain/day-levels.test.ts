import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DayLevels } from "../api/schemas.js";
import { countWords, dayParts, MOST_MARKS, toggled } from "./day-levels.js";
import type { Bar } from "./prices.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const bar = (time: number): Bar => [time, 1, 2, 0.5, 1];

describe("a day's levels, cut into days", () => {
  // Invariant: every bar is in exactly one part, no part crosses midnight UTC, each band is that bar's own, and
  // what the day before ended with comes only from bars of the day it is drawn over (MN-DL-1).
  it("holds each bar once, in its own day", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 90 }), fc.uniqueArray(fc.integer({ min: 0, max: 99 }), { maxLength: 100 }), fc.boolean(), (start, kept, gaps) => {
        const bars = [...kept].sort((a, b) => a - b).map((h) => bar((20_000 * 24 + start + h) * HOUR));
        const dayOf = (b: Bar | undefined): number => Math.floor((b?.[0] ?? -1) / DAY);
        const levels: DayLevels = {
          vwap: bars.map((_, i) => (gaps && i % 5 === 0 ? null : i)),
          sigma: bars.map((_, i) => i / 10),
          before: { poc: bars.map(dayOf), high: bars.map((b) => dayOf(b) + 1), low: bars.map((b) => dayOf(b) - 1) },
          days: [],
        };
        const parts = dayParts(bars, levels);
        expect(parts.flatMap((p) => p.bands.map((_, k) => p.from + k))).toEqual(bars.map((_, i) => i));
        for (const p of parts) {
          expect(dayOf(bars[p.from])).toBe(dayOf(bars[p.to]));
          expect(p.bands).toHaveLength(p.to - p.from + 1);
          expect(p.before).toEqual({ poc: dayOf(bars[p.from]), high: dayOf(bars[p.from]) + 1, low: dayOf(bars[p.from]) - 1 });
          p.bands.forEach((b, k) => expect(b).toEqual(gaps && (p.from + k) % 5 === 0 ? null : { mid: p.from + k, sigma: (p.from + k) / 10 }));
        }
        parts.slice(1).forEach((p, k) => expect(dayOf(bars[p.from])).toBeGreaterThan(dayOf(bars[parts[k]?.from ?? 0])));
      }),
    );
  });
  it("draws nothing of a day before that is not known", () => {
    const none = { vwap: [1], sigma: [1], before: { poc: [null], high: [null], low: [null] }, days: [] };
    expect(dayParts([bar(0)], none)[0]?.before).toBeNull();
    expect(dayParts([], none)).toEqual([]);
  });
});

describe("circling bars", () => {
  // Invariant: in order, never twice, never more than the server reads, and circling twice changes nothing.
  it("keeps marks in order, and takes one off when it is clicked again", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 30 }), { maxLength: 60 }), fc.integer({ min: 0, max: 30 }), (clicks, last) => {
        const marks = clicks.reduce<readonly number[]>(toggled, []);
        expect(marks).toEqual([...new Set(marks)].sort((a, b) => a - b));
        expect(marks.length).toBeLessThanOrEqual(MOST_MARKS);
        if (marks.includes(last) || marks.length < MOST_MARKS) expect(toggled(toggled(marks, last), last)).toEqual(marks);
        else expect(toggled(marks, last)).toBe(marks);
      }),
    );
  });
  it("MN-DL-5: says the losses beside the wins, and first when there are more", () => {
    const say = (won: number, lost: number, not_ended = 0) => countWords({ times: won + lost + not_ended, won, lost, not_ended });
    expect([say(0, 0), say(2, 3), say(3, 2), say(2, 2), say(0, 4, 1)]).toEqual(["It never happened", "Lost 3, won 2", "Won 3, lost 2", "Won 2, lost 2", "Lost 4, won 0, 1 still open"]);
  });
});
