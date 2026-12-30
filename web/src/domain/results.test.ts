import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { byDay, saysTrades, spread, stairs, underwater, weeks, within } from "./results.js";

const DAY = 86_400_000;
const curve = fc.array(fc.record({ gap: fc.integer({ min: 0, max: 3 * DAY }), equity: fc.integer({ min: 0, max: 1e9 }) }), { maxLength: 60 }).map((steps) => {
  let at = 1_700_000_000_000;
  return steps.map((s) => ({ at: (at += s.gap), equity: s.equity }));
});

describe("what an account did", () => {
  // Never above its best, and exactly at it whenever it makes a new one.
  it("is below its best by how much it fell", () => {
    expect(underwater([100, 110, 99, 110, 121].map((equity, at) => ({ at, equity }))).map((c) => Math.round(c.value))).toEqual([0, 0, -10, 0, 0]);
    fc.assert(
      fc.property(curve, (ps) => {
        const under = underwater(ps);
        ps.forEach((p, i) => {
          const best = Math.max(...ps.slice(0, i + 1).map((q) => q.equity));
          expect(under[i]?.value).toBeLessThanOrEqual(0);
          expect(under[i]?.value).toBeGreaterThanOrEqual(-100);
          expect(under[i]?.value === 0).toBe(p.equity === best);
        });
      }),
    );
  });
  // Days follow one another with none missing, and add up to the whole change.
  it("is the sum of its days", () => {
    expect(byDay([{ at: 0, equity: 100 }, { at: DAY - 1, equity: 90 }, { at: DAY, equity: 95 }, { at: 3 * DAY, equity: 100 }])).toEqual([{ at: 0, value: -10 }, { at: DAY, value: 5 }, { at: 2 * DAY, value: 0 }, { at: 3 * DAY, value: 5 }]);
    expect(byDay([])).toEqual([]);
    fc.assert(
      fc.property(curve, (ps) => {
        const days = byDay(ps);
        expect(days.reduce((n, d) => n + d.value, 0)).toBe((ps.at(-1)?.equity ?? 0) - (ps[0]?.equity ?? 0));
        days.forEach((d, i) => expect(d.at).toBe((days[0]?.at ?? 0) + i * DAY));
      }),
    );
  });
  it("counts up and down apart, and places a value in its range", () => {
    expect(spread([3, -2, 0, 5, 1].map((value, at) => ({ at, value })))).toEqual({ best: 5, worst: -2, up: 3, down: 1 });
    expect(spread([])).toEqual({ best: 0, worst: 0, up: 0, down: 0 });
    expect([within(5, 0, 10), within(-1, 0, 10), within(11, 0, 10), within(3, 3, 3), within(5, 4, 8)]).toEqual([0.5, 0, 1, 0.5, 0.25]);
  });
});

describe("the story of a result", () => {
  const values = fc.array(fc.record({ at: fc.nat(), value: fc.integer({ min: -1e9, max: 1e9 }) }), { maxLength: 60 });
  // Each step starts where the one before it ended, and the last ends at the sum.
  it("climbs from trade to trade to the whole", () => {
    expect(stairs([{ at: 1, value: 5 }, { at: 2, value: -8 }])).toEqual([{ at: 1, value: 5, from: 0, to: 5 }, { at: 2, value: -8, from: 5, to: -3 }]);
    fc.assert(
      fc.property(values, (all) => {
        const s = stairs(all);
        s.forEach((x, i) => {
          expect(x.from).toBe(i === 0 ? 0 : s[i - 1]?.to);
          expect(x.to - x.from).toBe(all[i]?.value);
        });
        expect(s.at(-1)?.to ?? 0).toBe(all.reduce((n, c) => n + c.value, 0));
      }),
    );
  });
  it("says what won and what lost", () => {
    const say = (...v: number[]): string => saysTrades(v.map((value, at) => ({ at, value })), (n) => `$${String(n)}`);
    expect(say(41, 40, -24)).toBe("2 wins made $81. 1 loss cost $24.");
    expect(say(5, 0)).toBe("1 win made $5, with no loss.");
    expect(say(-5, -6)).toBe("2 losses cost $11, with no win.");
    expect(say(5, 6)).toBe("2 wins made $11, with no loss.");
    expect(say(-5)).toBe("1 loss cost $5, with no win.");
    expect(say(5, -6)).toBe("1 win made $5. 1 loss cost $6.");
    expect(say(5, -6, -7)).toBe("1 win made $5. 2 losses cost $13.");
    expect(say(0)).toBe("No trade made or lost anything.");
    expect(say()).toBe("No trade made or lost anything.");
  });
  // Every day is there once, in order, under its own weekday.
  it("puts days in weeks that start on a Monday", () => {
    const monday = Date.UTC(2026, 11, 28);
    expect(weeks([{ at: monday, value: 1 }]).map((w) => w.map((d) => d?.value ?? null))).toEqual([[1, null, null, null, null, null, null]]);
    expect(weeks([])).toEqual([]);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 40_000 }), fc.integer({ min: 1, max: 400 }), (start, n) => {
        const days = Array.from({ length: n }, (_, i) => ({ at: (start + i) * DAY, value: i }));
        const all = weeks(days);
        expect(all.flat().filter((d) => d !== null)).toEqual(days);
        for (const w of all) {
          expect(w).toHaveLength(7);
          w.forEach((d, i) => {
            if (d !== null) expect((new Date(d.at).getUTCDay() + 6) % 7).toBe(i);
          });
        }
      }),
    );
  });
});
