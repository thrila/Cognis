import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Bar } from "./prices.js";
import { dealsOf, roomLeft, shownBars, stageScale, type Fill } from "./stage.js";

const price = fc.double({ min: 1e-8, max: 1e9, noNaN: true });
const bar = fc.tuple(price, price, price, price).map(([a, b, c, d]): Omit<Bar, never> => [0, a, Math.max(a, b, c, d), Math.min(a, b, c, d), b]);
const bars = fc.array(bar, { minLength: 1, maxLength: 300 }).map((all) => all.map((b, i): Bar => [i * 60_000, b[1], b[2], b[3], b[4]]));
const fill = fc.record({ kind: fc.constantFrom("open", "close"), side: fc.constantFrom("long", "short"), status: fc.constantFrom("filled", "refused"), price: fc.option(price.map(String)), pnl: fc.option(fc.integer().map(String)), created_at: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }) });
const order = (kind: string, created_at: number, p: string | null, pnl: string | null = null, status = "filled"): Fill => ({ kind, side: "long", status, price: p, pnl, created_at });

describe("the stage", () => {
  // Invariant: a trade never ends before it began, no exit is used twice, and at most one is open, the last.
  it("pairs each entry with the exit after it", () => {
    fc.assert(
      fc.property(fc.array(fill, { maxLength: 40 }), (orders) => {
        const deals = dealsOf(orders);
        const outs = orders.filter((o) => o.kind === "close" && o.status === "filled" && o.price !== null).length;
        expect(deals.filter((d) => d.to !== null).length).toBeLessThanOrEqual(outs);
        expect(new Set(deals.map((d) => d.from)).size).toBeLessThanOrEqual(orders.filter((o) => o.kind === "open").length);
        for (const [i, d] of deals.entries()) {
          if (d.to === null) expect(i).toBe(deals.length - 1);
          else expect(d.to).toBeGreaterThanOrEqual(d.from);
          expect(d.exit === null).toBe(d.to === null);
        }
      }),
    );
    // A second exit has no entry left to close.
    expect(dealsOf([order("open", 1, "10"), order("close", 2, "11"), order("close", 3, "12")])).toHaveLength(1);
    expect(dealsOf([order("close", 3, "12", "-4"), order("open", 1, "10"), order("open", 5, "11"), order("open", 9, "13", null, "refused")])).toEqual([
      { from: 1, entry: 10, to: 3, exit: 12, good: false },
      { from: 5, entry: 11, to: null, exit: null, good: true },
    ]);
  });
  // Invariant: everything drawn is inside the drawing, below the figures, and a higher price is never lower down.
  it("keeps every bar and level in view and in order", () => {
    fc.assert(
      fc.property(bars, fc.array(price, { maxLength: 3 }), (all, levels) => {
        const s = stageScale(all, levels);
        for (const p of [...levels, ...all.flatMap((b) => [b[2], b[3]])]) expect(s.y(p) >= 34 - 1e-6 && s.y(p) <= 94 + 1e-6).toBe(true);
        for (const b of all) {
          expect(s.y(b[2])).toBeLessThanOrEqual(s.y(b[3]));
          const x = s.x(b[0]);
          expect(x !== null && x > 0 && x < 80).toBe(true);
        }
        expect(s.x(-1)).toBeNull();
      }),
    );
  });
  it("shows the latest bars, and back to an open trade when it can", () => {
    const all = Array.from({ length: 300 }, (_, i): Bar => [i, 1, 1, 1, 1]);
    expect(shownBars(all, null)).toHaveLength(96);
    expect(shownBars(all, 280)).toHaveLength(96);
    expect(shownBars(all, 150)[0]?.[0]).toBe(138);
    expect(shownBars(all, 2)).toHaveLength(240);
    expect(shownBars(all, null).at(-1)?.[0]).toBe(299);
    expect(shownBars(all.slice(0, 5), 1)).toHaveLength(5);
  });
  // Invariant: the room said is never more than the room to either line, and never negative.
  it("says the room left to the nearer line", () => {
    const usd = fc.double({ min: 0, max: 1e9, noNaN: true });
    fc.assert(
      fc.property(usd, usd, usd, usd, usd, (equity, daily, dayStart, whole, start) => {
        const r = roomLeft({ equity, daily, dayStart, whole, start });
        expect(r.left).toBe(Math.max(0, Math.min(equity - daily, equity - whole)));
        expect(r.percent >= 0 && r.percent <= 100).toBe(true);
      }),
    );
    expect(roomLeft({ equity: 4_950, daily: 4_900, dayStart: 5_000, whole: 4_775, start: 5_000 })).toEqual({ left: 50, line: "day", percent: 50 });
    expect(roomLeft({ equity: 4_800, daily: 4_704, dayStart: 4_800, whole: 4_775, start: 5_000 })).toMatchObject({ left: 25, line: "whole" });
  });
});
