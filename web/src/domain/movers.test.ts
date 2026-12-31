import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LiveStat } from "../platform/live.js";
import { fundingText, readings, sorted, SORTS } from "./movers.js";

const stat = fc.record({ price: fc.double({ min: 1e-9, max: 1e9, noNaN: true }), change: fc.option(fc.double({ min: -100, max: 1e6, noNaN: true })), volumeUsd: fc.double({ min: 0, max: 1e12, noNaN: true }), openUsd: fc.double({ min: 0, max: 1e12, noNaN: true }), funding: fc.double({ min: -5, max: 5, noNaN: true }) });
const names = fc.uniqueArray(fc.stringMatching(/^[A-Z]{1,5}$/), { maxLength: 30 });
const markets = names.chain((all) => fc.tuple(fc.constant(all), fc.array(stat, { minLength: all.length, maxLength: all.length })));

describe("the order of markets", () => {
  // Invariant: the same markets, none lost or twice; each at least as strong as the next by the plain reading of
  // what was asked for; ones without numbers last.
  it("is by what was asked for", () => {
    fc.assert(
      fc.property(markets, fc.constantFrom(...SORTS.map((s) => s.value)), fc.nat(), ([all, stats], by, gone) => {
        const known = new Map<string, LiveStat>(all.flatMap((n, i) => { const s = stats[i]; return s === undefined || (all.length > 0 && i === gone % all.length) ? [] : [[n, s] as const]; }));
        const got = sorted(all.map((symbol) => ({ symbol })), known, by).map((m) => m.symbol);
        expect([...got].sort()).toEqual([...all].sort());
        const of = { moved: (s: LiveStat) => Math.abs(s.change ?? 0), volume: (s: LiveStat) => s.volumeUsd, funding: (s: LiveStat) => Math.abs(s.funding), open: (s: LiveStat) => s.openUsd };
        got.slice(1).forEach((b, i) => {
          const a = got[i] ?? "";
          if (by === "name") return expect(a < b).toBe(true);
          const [x, y] = [known.get(a), known.get(b)];
          if (x === undefined) expect(y).toBeUndefined();
          else if (y !== undefined) {
            expect(of[by](x)).toBeGreaterThanOrEqual(of[by](y));
            if (of[by](x) === of[by](y)) expect(a < b).toBe(true);
          }
        });
      }),
    );
  });
});

describe("what stands out", () => {
  it("names the strongest, the weakest and the most crowded, of markets really traded", () => {
    const s = (change: number | null, funding: number, volumeUsd = 1e6): LiveStat => ({ price: 1, change, volumeUsd, openUsd: 1, funding });
    expect(readings(new Map([["A", s(5, 0.01)], ["B", s(-7, -0.02)], ["C", s(2, 0)], ["THIN", s(900, 4, 99_999)], ["NEW", s(null, 0)]]))).toEqual([
      { symbol: "A", what: "Up most today", value: "+5.00%", good: true },
      { symbol: "B", what: "Down most today", value: "−7.00%", good: false },
      { symbol: "B", what: "Shorts pay most, every 8h", value: "+0.0200%", good: null },
    ]);
    expect(readings(new Map([["A", s(5, 0.01)]])).map((r) => r.what)).toEqual(["Up most today", "Longs pay most, every 8h"]);
    expect(readings(new Map([["A", s(null, 0)]]))).toEqual([]);
    expect(readings(new Map())).toEqual([]);
    expect([fundingText(-0.01), fundingText(0.00786)]).toEqual(["−0.0100%", "+0.0079%"]);
  });
});
