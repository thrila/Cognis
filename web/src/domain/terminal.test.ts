import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { marketsOf, movers, totals, tradeResults } from "./terminal.js";

const cash = fc.integer({ min: 0, max: 99_999_999_999 });
const text = (cents: number): string => (cents / 100).toFixed(2);

describe("home's totals", () => {
  // Paper, sandbox and live are three kinds of money: each run is in exactly one total, to the cent.
  it("never adds one kind of money to another", () => {
    const run = fc.record({ mode: fc.constantFrom("paper" as const, "sandbox" as const, "live" as const), e: cash, d: cash, open: fc.boolean() });
    fc.assert(
      fc.property(fc.array(run, { maxLength: 30 }), (runs) => {
        const got = totals(runs.map((r) => ({ mode: r.mode, equity: text(r.e), start_of_day: text(r.d), position: r.open ? {} : null })));
        for (const mode of ["paper", "sandbox", "live"] as const) {
          const mine = runs.filter((r) => r.mode === mode);
          const sum = (f: (r: (typeof runs)[number]) => number): bigint => mine.reduce((n, r) => n + BigInt(f(r)), 0n);
          const t = got.find((x) => x.mode === mode);
          if (mine.length === 0) expect(t).toBeUndefined();
          else expect([t?.runs, BigInt(Math.round((t?.equity ?? 0) * 100)), BigInt(Math.round((t?.today ?? 0) * 100)), t?.open]).toEqual([mine.length, sum((r) => r.e), sum((r) => r.e) - sum((r) => r.d), mine.filter((r) => r.open).length]);
        }
      }),
    );
    expect(totals(["paper", "live"].map((m) => ({ mode: m === "live" ? "live" : "paper", equity: "1", start_of_day: "1", position: null }))).map((t) => t.mode)).toEqual(["live", "paper"]);
  });
});

describe("what moved", () => {
  // Nothing left out moved further than anything shown, and a market with no change known is not a zero.
  it("shows the furthest movers, up first", () => {
    const asset = fc.record({ symbol: fc.string({ minLength: 1, maxLength: 5 }), price_usd: fc.option(fc.double({ min: 0, max: 1e6, noNaN: true })), change_24h_pct: fc.option(fc.double({ min: -100, max: 1e4, noNaN: true })) });
    fc.assert(
      fc.property(fc.array(asset, { maxLength: 60 }), fc.integer({ min: 1, max: 12 }), (all, most) => {
        const got = movers(all, most);
        const known = all.flatMap((a) => (a.change_24h_pct === null ? [] : [Math.abs(a.change_24h_pct)])).sort((a, b) => b - a);
        expect(got.map((m) => Math.abs(m.change)).sort((a, b) => b - a)).toEqual(known.slice(0, most));
        got.forEach((m, i) => {
          expect(m.change).toBeLessThanOrEqual(got[i - 1]?.change ?? Infinity);
          expect(m.share).toBeGreaterThanOrEqual(0);
          expect(m.share).toBeLessThanOrEqual(1);
        });
        if ((known[0] ?? 0) > 0) expect(Math.max(...got.map((m) => m.share))).toBe(1);
      }),
    );
    expect(movers([{ symbol: "A", change_24h_pct: -4, price_usd: 2 }, { symbol: "B", change_24h_pct: 2 }, { symbol: "C" }], 5)).toEqual([{ symbol: "B", price: null, change: 2, share: 0.5 }, { symbol: "A", price: 2, change: -4, share: 1 }]);
  });
});

describe("what each trade made", () => {
  it("is every filled close with a result, oldest first", () => {
    const o = (kind: string, status: string, pnl: string | null, created_at: number) => ({ kind, status, pnl, created_at });
    expect(tradeResults([o("close", "filled", "-2.5", 9), o("open", "filled", "1", 1), o("close", "rejected", "7", 2), o("close", "filled", null, 3), o("close", "filled", "4", 4)])).toEqual([{ at: 4, value: 4 }, { at: 9, value: -2.5 }]);
  });
});

describe("what a run trades", () => {
  it("names the market it is in, its only one, or how many it watches", () => {
    const many = { symbol: "BTC", universe: ["BTC", "ETH", "SOL"], position: null };
    expect([marketsOf(many), marketsOf({ ...many, position: { symbol: "ETH" } }), marketsOf({ ...many, universe: ["BTC"] })]).toEqual(["3 markets", "ETH", "BTC"]);
  });
});
