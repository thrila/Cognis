import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fillIn, isMarketScenario, MARKET_PRESETS, marketScenarioSchema, parseMarketScenario, place, replayOf, shaken, silentIn, tradeToMeet, walkBps, type MarketEvent, type MarketScenario } from "./market-scenario.js";
import type { Candle } from "./playbook.js";

const HOUR = 3_600_000;
const flat = (n: number, close = 100_000_000n): Candle[] => Array.from({ length: n }, (_, i) => ({ time: i * HOUR, open: close, high: close, low: close, close }));
const candle = fc.tuple(fc.bigInt({ min: 1n, max: 10n ** 16n }), fc.bigInt({ min: 1n, max: 10n ** 16n }), fc.bigInt({ min: 0n, max: 10n ** 15n }), fc.bigInt({ min: 0n, max: 10n ** 15n }));
const tape = fc.array(candle, { minLength: 5, maxLength: 60 }).map((cs) =>
  cs.map(([open, close, up, down], i): Candle => {
    const [top, bottom] = open > close ? [open, close] : [close, open];
    return { time: i * HOUR, open, close, high: top + up, low: bottom - down < 1n ? 1n : bottom - down };
  }),
);
const bars = fc.integer({ min: 1, max: 500 });
const pct = fc.double({ min: -95, max: 500, noNaN: true });
const when = fc.oneof(fc.record({ bar: fc.integer({ min: 0, max: 70 }) }), fc.record({ at_pct: fc.integer({ min: 0, max: 100 }) }), fc.record({ after_first_trade: fc.integer({ min: 0, max: 20 }) }));
const event: fc.Arbitrary<MarketEvent> = fc.oneof(
  fc.record({ type: fc.constant("move" as const), when, pct, bars, back_pct: fc.integer({ min: 0, max: 100 }), back_bars: bars }),
  fc.record({ type: fc.constant("gap" as const), when, pct }),
  fc.record({ type: fc.constant("wick" as const), when, pct }),
  fc.record({ type: fc.constant("swings" as const), when, times: fc.double({ min: 0, max: 5, noNaN: true }), bars }),
  fc.record({ type: fc.constant("costs" as const), when, bps: fc.integer({ min: 1, max: 1_000 }), bars }),
  fc.record({ type: fc.constant("silence" as const), when, bars }),
);
const shake = (c: Candle[], events: MarketEvent[], first: number | null = null) => {
  const placed = place(events, c.map((x) => x.time), first, HOUR);
  return { placed, out: shaken("SOL", c, placed) };
};
const at = (bar: number) => ({ bar });

describe("market scenarios", () => {
  it("MN-MS-1 and 3: leaves every bar before the first event alone, and makes only possible bars", () => {
    fc.assert(
      fc.property(tape, fc.array(event, { minLength: 1, maxLength: 5 }), fc.option(fc.integer({ min: 0, max: 59 })), (c, events, first) => {
        const { placed, out } = shake(c, events, first === null ? null : (c[first]?.time ?? null));
        expect(out.map((b) => b.time)).toEqual(c.map((b) => b.time));
        const begins = Math.min(...placed.map((p) => p.at ?? Infinity));
        for (const [i, b] of out.entries()) {
          if (b.time < begins) expect(b).toEqual(c[i]);
          expect(b.low >= 1n && b.low <= b.open && b.low <= b.close && b.high >= b.open && b.high >= b.close).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("MN-MS-4: only ever makes a fill worse, and only while it lasts", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000 }), fc.integer({ min: 0, max: 30 }), fc.integer({ min: 1, max: 20 }), fc.boolean(), fc.bigInt({ min: 1n, max: 10n ** 13n }), fc.bigInt({ min: 1n, max: 10n ** 12n }), fc.integer({ min: 0, max: 60 }), fc.double({ min: 1, max: 100, noNaN: true }), (bps, start, len, buy, price, size, t, left_pct) => {
        const events: MarketEvent[] = [{ type: "costs", when: at(start), bps, bars: len }, { type: "thin_book", when: at(start), near: [{ within_pct: 0.1, bid_usd: 100, ask_usd: 50 }, { within_pct: 1, bid_usd: 1_000, ask_usd: 500 }], left_pct, bars: len }];
        const { placed } = shake(flat(60), events);
        const got = fillIn(placed)({ symbol: "SOL", time: t * HOUR, buy, size, price });
        const on = t >= start && t < start + len;
        expect(on ? (buy ? got >= price : got <= price) : got === price).toBe(true);
        expect(got).toBeGreaterThan(0n);
      }),
    );
  });

  it("moves, gives some back, and stays there", () => {
    const { out } = shake(flat(10), [{ type: "move", when: at(2), pct: -20, bars: 2, back_pct: 50, back_bars: 2 }]);
    expect(out.map((b) => Number(b.close) / 1e6)).toEqual([100, 100, 90, 80, 85, 90, 90, 90, 90, 90]);
    expect(out[2]).toMatchObject({ open: 100_000_000n, low: 90_000_000n });
  });
  it("gaps between bars, and wicks inside one", () => {
    const gap = shake(flat(4), [{ type: "gap", when: at(2), pct: -8 }]).out;
    expect(gap.map((b) => [Number(b.open) / 1e6, Number(b.high) / 1e6])).toEqual([[100, 100], [100, 100], [92, 92], [92, 92]]);
    const wick = shake(flat(4), [{ type: "wick", when: at(1), pct: -30 }, { type: "wick", when: at(2), pct: 30 }]).out;
    expect(wick.map((b) => [Number(b.low) / 1e6, Number(b.high) / 1e6, Number(b.close) / 1e6])).toEqual([[100, 100, 100], [70, 100, 100], [100, 130, 100], [100, 100, 100]]);
  });
  it("makes swings wilder or stops them, and carries on from there", () => {
    const c = [100, 110, 121, 121].map((v, i): Candle => ({ time: i * HOUR, open: BigInt(Math.round((i === 0 ? 100 : [100, 110, 121][i - 1] ?? 0) * 1e8)), high: BigInt(v * 1e8), low: BigInt(Math.round(([100, 100, 110, 121][i] ?? 0) * 1e8)), close: BigInt(v * 1e8) }));
    const close = (times: number, len: number) => shake(c, [{ type: "swings", when: at(1), times, bars: len }]).out.map((b) => Number(b.close) / 1e8);
    expect(close(2, 1)).toEqual([100, 120, 132, 132]);
    expect(close(0, 2)).toEqual([100, 100, 100, 100]);
  });
  it("walks a thin book: each slice at the far edge of its band, the rest at twice the widest", () => {
    const near = [{ within_pct: 0.1, bid_usd: 1_000, ask_usd: 500 }, { within_pct: 1, bid_usd: 3_000, ask_usd: 1_500 }];
    expect(walkBps({ near, left_pct: 100 }, false, 1_000)).toBe(10);
    expect(walkBps({ near, left_pct: 100 }, false, 2_000)).toBe(55);
    expect(walkBps({ near, left_pct: 100 }, true, 1_000)).toBe(55);
    expect(walkBps({ near, left_pct: 50 }, false, 2_000)).toBe(103);
    expect(walkBps({ near, left_pct: 100 }, false, 0)).toBe(0);
  });
  it("waits for the first trade, and does not happen without one", () => {
    const events: MarketEvent[] = [{ type: "silence", when: { after_first_trade: 2 }, bars: 3 }];
    const { placed } = shake(flat(20), events, 5 * HOUR);
    expect(placed[0]).toMatchObject({ at: 7 * HOUR, until: 10 * HOUR });
    expect([6, 7, 9, 10].map((h) => silentIn(placed)("SOL", h * HOUR))).toEqual([false, true, true, false]);
    expect(shake(flat(20), events).placed[0]).toMatchObject({ at: null, until: null });
  });
  it("only happens in the markets it names", () => {
    const events: MarketEvent[] = [{ type: "gap", when: at(1), pct: 10, symbols: ["ETH"] }];
    const c = flat(5);
    const placed = place(events, c.map((x) => x.time), null, HOUR);
    expect(shaken("SOL", c, placed)).toBe(c);
    expect(shaken("ETH", c, placed)[1]?.close).toBe(110_000_000n);
  });
  it("carries on from the last real bar with prices of your own", () => {
    const s: MarketScenario = { name: "x", about: "", bars: 50, events: [], prices: [{ symbol: "SOL", bars: [[10, 12, 9, 11], [11, 11, 5, 5]] }] };
    const { markets, from } = replayOf([{ symbol: "SOL", candles: flat(100) }, { symbol: "ETH", candles: flat(100) }], s, "1h");
    expect(markets[0]?.candles.slice(-2)).toEqual([{ time: 100 * HOUR, open: 100_000_000n, high: 120_000_000n, low: 90_000_000n, close: 110_000_000n }, { time: 101 * HOUR, open: 110_000_000n, high: 110_000_000n, low: 50_000_000n, close: 50_000_000n }]);
    expect([markets[1]?.candles.length, from]).toEqual([100, 52 * HOUR]);
  });
  it("is read strictly, and its ready-made ones are all valid", () => {
    for (const [id, s] of Object.entries(MARKET_PRESETS)) expect([id, id === "calm" || parseMarketScenario(s).ok]).toEqual([id, true]);
    const bad = (input: unknown): string | null => {
      const r = parseMarketScenario(input);
      return r.ok ? null : (r.issues[0]?.path ?? "");
    };
    expect(bad({ name: "x", events: [] })).toBe("events");
    expect(bad({ name: "x", events: [{ type: "gap", when: at(1), pct: -100 }] })).toBe("events.0.pct");
    expect(bad({ name: "x", prices: [{ symbol: "SOL", bars: [[10, 9, 8, 10]] }] })).toBe("prices.0.bars.0");
    expect(bad({ name: "x", events: [{ type: "thin_book", when: at(1), bars: 1, near: [{ within_pct: 1, bid_usd: 5, ask_usd: 5 }, { within_pct: 2, bid_usd: 4, ask_usd: 6 }] }] })).toBe("events.0.near");
  });

  it("lasts exactly as long as it says, and starts where it says", () => {
    const times = flat(100).map((c) => c.time);
    const when = at(10);
    const cases: [MarketEvent, number][] = [
      [{ type: "gap", when, pct: 5 }, 11],
      [{ type: "wick", when, pct: 5 }, 11],
      [{ type: "move", when, pct: 5, bars: 4, back_pct: 0, back_bars: 7 }, 14],
      [{ type: "move", when, pct: 5, bars: 4, back_pct: 1, back_bars: 7 }, 21],
      [{ type: "silence", when, bars: 6 }, 16],
      // Past the last bar, it ends one bar after it.
      [{ type: "silence", when, bars: 500 }, 100],
    ];
    for (const [e, until] of cases) expect(place([e], times, null, HOUR)).toEqual([{ event: e, at: 10 * HOUR, until: until * HOUR }]);
    const e = { type: "silence" as const, bars: 1 };
    const starts = (w: MarketEvent["when"], first: number | null = null) => place([{ ...e, when: w }], times, first, HOUR)[0]?.at;
    expect([starts({ at_pct: 0 }), starts({ at_pct: 37 }), starts({ at_pct: 100 }), starts(at(99)), starts(at(100))]).toEqual([0, 37 * HOUR, null, 99 * HOUR, null]);
    // A first trade on the very first bar counts; a time that is not a bar does not.
    expect([starts({ after_first_trade: 3 }, 0), starts({ after_first_trade: 3 }, 5), starts({ after_first_trade: 3 })]).toEqual([3 * HOUR, null, null]);
  });

  it("waits for a trade that is still open when the last event starts, or else takes the first", () => {
    const times = flat(50).map((c) => c.time);
    const t = (a: number, b: number) => ({ openedAt: a * HOUR, closedAt: b * HOUR });
    const wait = (...n: number[]): MarketEvent[] => n.map((k) => ({ type: "gap", when: { after_first_trade: k }, pct: -8 }));
    const trades = [t(3, 4), t(8, 10), t(20, 23)];
    expect(tradeToMeet(wait(0), trades, times)).toBe(3 * HOUR);
    expect(tradeToMeet(wait(1), trades, times)).toBe(8 * HOUR);
    // Open until the moment it starts is not open when it starts.
    expect(tradeToMeet(wait(2), trades, times)).toBe(20 * HOUR);
    expect(tradeToMeet(wait(0, 2), trades, times)).toBe(20 * HOUR);
    expect(tradeToMeet(wait(9), trades, times)).toBe(3 * HOUR);
    expect(tradeToMeet([{ type: "gap", when: at(5), pct: 1 }], trades, times)).toBe(3 * HOUR);
    expect(tradeToMeet(wait(1), [], times)).toBeNull();
  });

  it("charges exactly the costs asked for, and the thin book's walk for that size, added up", () => {
    const o = { symbol: "SOL", time: 5 * HOUR, size: 200_000_000n, price: 100_000_000n };
    const price = (events: MarketEvent[], buy: boolean, over: Partial<typeof o> = {}): bigint => fillIn(shake(flat(20), events).placed)({ ...o, ...over, buy });
    const costs: MarketEvent = { type: "costs", when: at(5), bps: 50, bars: 2 };
    const near = [{ within_pct: 1, bid_usd: 1e9, ask_usd: 1e9 }];
    const book: MarketEvent = { type: "thin_book", when: at(5), near, left_pct: 100, bars: 2 };
    expect([price([costs], true), price([costs], false)]).toEqual([100_500_000n, 99_500_000n]);
    expect([price([book], true), price([book], false)]).toEqual([101_000_000n, 99_000_000n]);
    expect(price([costs, book], true)).toBe(101_500_000n);
    expect([4, 7].map((t) => price([costs, book], true, { time: t * HOUR }))).toEqual([o.price, o.price]);
    expect(price([{ ...costs, symbols: ["BTC"] }], true)).toBe(o.price);
    // $200 of orders against $100 in the band: half at its edge, half at twice that.
    expect(price([{ ...book, near: [{ within_pct: 1, bid_usd: 100, ask_usd: 100 }] }], true)).toBe(101_500_000n);
    // However many are piled on, a sale still gets something.
    expect(price(Array.from({ length: 12 }, () => ({ ...costs, bps: 1_000 })), false)).toBe(5_000_000n);
    expect(silentIn(shake(flat(20), [costs]).placed)("SOL", 5 * HOUR)).toBe(false);
  });

  it("says what is wrong and where", () => {
    const issues = (x: unknown) => { const r = parseMarketScenario(x); return r.ok ? [] : r.issues; };
    const book = (near: unknown) => issues({ name: "n", events: [{ type: "thin_book", when: at(1), near, bars: 5 }] });
    const band = (within_pct: number, bid_usd: number, ask_usd: number) => ({ within_pct, bid_usd, ask_usd });
    expect(issues({ name: "n" })).toEqual([{ path: "events", message: "give it at least one event, or prices of your own" }]);
    expect(book([band(0.1, 5, 5), band(0.5, 5, 5)])).toEqual([]);
    const out = [{ path: "events.0.near", message: "bands go outwards, each counting the ones inside it" }];
    for (const bad of [band(0.1, 6, 6), band(0.5, 4, 6), band(0.5, 6, 4)]) expect(book([band(0.1, 5, 5), bad])).toEqual(out);
    const own = (...b: number[]) => issues({ name: "n", prices: [{ symbol: "SOL", bars: [[10, 10, 10, 10], b] }] });
    const wrong = [{ path: "prices.0.bars.1", message: "a bar is [open, high, low, close]: its high is the highest and its low the lowest" }];
    expect(own(10, 12, 8, 12)).toEqual([]);
    expect(own(8, 12, 8, 10)).toEqual([]);
    for (const b of [[10, 11, 8, 12], [12, 11, 8, 10], [10, 12, 11, 12], [12, 12, 11, 10]]) expect(own(...b)).toEqual(wrong);
    expect([{ events: [] }, { prices: [] }, { shocks: [] }, {}, null, "events", undefined].map(isMarketScenario)).toEqual([true, true, false, false, false, false, false]);
    expect(z.object({ type: z.literal("object"), required: z.array(z.string()) }).parse(marketScenarioSchema()).required).toEqual(["name"]);
  });

  it("starts the replay as many bars back as asked, counting your own", () => {
    const m = [{ symbol: "SOL", candles: flat(50) }, { symbol: "BTC", candles: flat(60) }];
    const s = (bars: number, own = 0): MarketScenario => ({ name: "n", about: "", bars, events: [], prices: own === 0 ? [] : [{ symbol: "SOL", bars: Array.from({ length: own }, (): [number, number, number, number] => [1, 1, 1, 1]) }] });
    expect([replayOf(m, s(20), "1h").from, replayOf(m, s(20, 5), "1h").from, replayOf(m, s(500), "1h").from, replayOf([], s(20), "1h").from]).toEqual([40 * HOUR, 45 * HOUR, 0, 0]);
    // Its own bars follow the newest bar of all the markets.
    expect(replayOf(m, s(20, 2), "1h").markets[0]?.candles.slice(-2).map((c) => c.time)).toEqual([60 * HOUR, 61 * HOUR]);
    expect(replayOf(m, s(20, 2), "1h").markets[1]).toBe(m[1]);
    expect(replayOf([{ symbol: "SOL", candles: [] }], s(20, 2), "1h").markets[0]?.candles).toEqual([]);
  });
});
