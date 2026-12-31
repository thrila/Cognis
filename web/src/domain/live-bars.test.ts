import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { keptBars, measured, withLive, type Bar } from "./prices.js";

const at = (t: number, close = 1): Bar => [t, 1, 9, 0.5, close];

describe("streamed bars over stored ones", () => {
  // MN-RT-4. Invariant: every stored bar before the newest stays as it was, times only rise, and each bar from the
  // newest stored one on is the last word streamed about it.
  it("MN-RT-4: never changes a bar before the newest stored one", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), fc.array(fc.tuple(fc.integer({ min: 0, max: 45 }), fc.double({ min: 0.5, max: 9, noNaN: true })), { maxLength: 80 }), (n, said) => {
        const stored = Array.from({ length: n }, (_, i) => at(i));
        const streamed = said.reduce<readonly Bar[]>((b, [t, c]) => keptBars(b, at(t, c)), []);
        const all = withLive(stored, streamed);
        expect(all.slice(0, Math.max(0, n - 1))).toEqual(stored.slice(0, Math.max(0, n - 1)));
        all.slice(1).forEach((b, i) => expect(b[0]).toBeGreaterThan(all[i]?.[0] ?? Infinity));
        if (n === 0) expect(all).toEqual([]);
        // Reference: the last word on each time that had not been passed when it came.
        const words = new Map<number, number>();
        let top = -1;
        for (const [t, c] of said) if (t >= top) { top = t; words.set(t, c); }
        for (const b of all.slice(Math.max(0, n - 1))) expect(b[4]).toBe(words.get(b[0]) ?? 1);
        if (n > 0) expect(all.filter((b) => b[0] >= n - 1).length).toBe(new Set([n - 1, ...[...words.keys()].filter((t) => t >= n - 1)]).size);
      }),
    );
  });
  it("keeps the newest thousand", () => {
    const many = Array.from({ length: 1_005 }, (_, i) => at(i)).reduce<readonly Bar[]>(keptBars, []);
    expect([many.length, many[0]?.[0]]).toEqual([1_000, 5]);
  });
});

describe("measuring", () => {
  const say = (v: number): string => v.toFixed(2);
  it("says the percent, the price and how long, either way round", () => {
    const [a, b] = [{ time: 0, price: 100 }, { time: 90_000_000 + 300_000, price: 101.5 }];
    expect(measured(a, b, say)).toBe("+1.50%, +1.50, 1d 1h 5m");
    expect(measured(b, a, say)).toBe("−1.48%, −1.50, 1d 1h 5m");
    expect(measured(a, a, say)).toMatch(/, same bar$/);
    expect(measured({ time: 0, price: 0 }, b, say)).toBe("+101.50, 1d 1h 5m");
  });
});
