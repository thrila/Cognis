import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { byDay, spread, underwater, within } from "./results.js";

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
