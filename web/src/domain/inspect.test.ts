import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Inspection } from "../api/schemas.js";
import { askWords, indexOf, quietWords, seenAt } from "./inspect.js";

const H = 3_600_000;
const some = fc.integer({ min: 1, max: 60 }).chain((n) => {
  const bars = Array.from({ length: n }, (_, i) => i);
  return fc.record({ dip: fc.subarray(bars), rise: fc.subarray(bars), asks: fc.subarray(bars) }).map(
    ({ dip, rise, asks }): Inspection => ({
      symbol: "SOL",
      timeframe: "1h",
      candles: bars.map((i) => [i * H, 1, 2, 0.5, i + 1]),
      plots: [{ label: "Trend", values: bars.map((i) => (i < 3 ? null : i)) }],
      signals: [{ name: "dip", times: dip.map((i) => i * H) }, { name: "rise", times: rise.map((i) => i * H) }],
      asks: asks.map((i) => ({ time: i * H, side: "long" as const, because: ["dip"] })),
      sealed_from: n * H,
    }),
  );
});

describe("looking at a bar", () => {
  // Invariant: a clicked bar shows that bar's own values, and only the signals that were true on it.
  it("shows exactly what the file said there", () => {
    fc.assert(
      fc.property(some, fc.nat({ max: 70 }), (x, at) => {
        const i = Math.min(at, x.candles.length - 1);
        const s = seenAt(x, at);
        expect(s).toMatchObject({ time: i * H, close: i + 1, values: [{ label: "Trend", value: i < 3 ? null : i }] });
        expect(s?.signals).toEqual(x.signals.filter((q) => q.times.includes(i * H)).map((q) => q.name));
        expect(s?.ask !== null).toBe(x.asks.some((a) => a.time === i * H));
        expect(indexOf(x, i * H)).toBe(i);
      }),
    );
  });
  it("says why in words, and which signal holds a quiet file back", () => {
    const base = { time: 0, close: 1, values: [], signals: [] };
    expect([askWords({ ...base, ask: null }), askWords({ ...base, ask: { side: "short", because: ["a", "b", "c"] } }), askWords({ ...base, ask: { side: "long", because: [] } })]).toEqual(["Asks for nothing here", "Would go short because of a, b and c", "Would go long"]);
    const x: Inspection = { symbol: "SOL", timeframe: "1h", candles: [[0, 1, 1, 1, 1], [H, 1, 1, 1, 1]], plots: [], signals: [{ name: "dip", times: [0, H] }, { name: "rise", times: [H] }], asks: [], sealed_from: 2 * H };
    expect(quietWords(x)).toBe('It asks for no trade on these bars. "rise" was true on 1 of 2.');
    expect(quietWords({ ...x, asks: [{ time: 0, side: "long", because: [] }] })).toBeNull();
    expect(seenAt({ ...x, candles: [] }, 0)).toBeNull();
  });
});
