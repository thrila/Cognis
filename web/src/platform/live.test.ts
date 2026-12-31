import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { newLive, readMessage, SILENT_MS, type Hears, type LiveBar } from "./live.js";

// SPEC.md "Live prices and moving a chart".

const bar = (over: object = {}, at: object = {}) => JSON.stringify({ channel: "candle", symbol: "BTC", timeframe: "5m", ...at, candle: { time: 1_798_708_800, open: 10, high: 12, low: 9, close: 11, volume: 1, ...over } });
const stat = { symbol: "BTC", markPrice: 110, prevDayMarkPrice: 100, openInterest: 2, dayVolumeUsd: 5, eightHourFundingRate: 0.01 };

/** Phoenix, a network that can drop, and a clock set by hand. */
function world() {
  let at = 0;
  let timers: { due: number; f: () => void }[] = [];
  interface Conn { readonly h: Hears; readonly sent: string[]; open: boolean }
  const conns: Conn[] = [];
  const live = newLive({
    connect: (h) => {
      const c: Conn = { h, sent: [], open: true };
      conns.push(c);
      return { send: (t) => c.sent.push(t), close: () => { c.open = false; } };
    },
    later: (f, ms) => {
      const t = { due: at + ms, f };
      timers.push(t);
      return () => { timers = timers.filter((x) => x !== t); };
    },
  });
  const pass = (ms: number): void => {
    const end = at + ms;
    for (;;) {
      const next = timers.filter((t) => t.due <= end).sort((a, b) => a.due - b.due)[0];
      if (next === undefined) break;
      at = next.due;
      timers = timers.filter((t) => t !== next);
      next.f();
    }
    at = end;
  };
  return { live, conns, pass, last: () => conns.at(-1) };
}

describe("reading the stream", () => {
  it("reads a bar in milliseconds, and each market's day", () => {
    expect(readMessage(bar())).toEqual({ kind: "bar", symbol: "BTC", timeframe: "5m", bar: [1_798_708_800_000, 10, 12, 9, 11] });
    const m = readMessage(JSON.stringify({ channel: "marketStatsV2", stats: [stat, { ...stat, symbol: "X", prevDayMarkPrice: 0 }, { symbol: "BAD" }] }));
    expect(m?.kind === "stats" ? [...m.stats.keys()] : []).toEqual(["BTC", "X"]);
    const btc = m?.kind === "stats" ? m.stats.get("BTC") : undefined;
    expect(btc).toMatchObject({ price: 110, volumeUsd: 5, openUsd: 220, funding: 0.01 });
    expect(btc?.change).toBeCloseTo(10);
    expect(m?.kind === "stats" ? m.stats.get("X")?.change : 0).toBeNull();
  });
  it("reads nothing from what is not a price", () => {
    for (const t of ["", "{", "null", bar({ low: 10.5 }), bar({ high: 10.5 }), bar({ close: -1 }), bar({ time: "now" }), bar({}, { channel: "trades" })]) expect(readMessage(t)).toBeNull();
    fc.assert(fc.property(fc.oneof(fc.string(), fc.json()), (t) => { expect(() => readMessage(t)).not.toThrow(); }));
  });
});

describe("one connection for the page", () => {
  it("opens when something listens, shares it, and closes a while after nothing does", () => {
    const w = world();
    expect(w.conns).toHaveLength(0);
    const got: LiveBar[] = [];
    const offs = [w.live.bars("BTC", "5m", (b) => got.push(b)), w.live.bars("BTC", "5m", (b) => got.push(b)), w.live.bars("SOL", "5m", () => undefined)];
    expect(w.conns).toHaveLength(1);
    w.last()?.h.open();
    expect(w.last()?.sent).toHaveLength(2);
    w.last()?.h.message(bar());
    expect(got).toHaveLength(2);
    w.last()?.h.message(bar({}, { symbol: "ETH" }));
    expect(got).toHaveLength(2);
    offs[0]?.();
    w.last()?.h.message(bar());
    expect(got).toHaveLength(3);
    offs.slice(1).forEach((f) => f());
    expect(w.last()?.sent.filter((s) => s.includes("unsubscribe"))).toHaveLength(2);
    w.pass(2_000);
    expect(w.last()?.open).toBe(true);
    // The next page wants prices before it closed: the same connection serves.
    const off = w.live.stats(() => undefined);
    w.pass(5_000);
    expect([w.conns.length, w.last()?.open]).toEqual([1, true]);
    off();
    w.pass(3_000);
    expect(w.last()?.open).toBe(false);
    w.pass(200_000);
    expect(w.conns).toHaveLength(1);
  });
  it("gives each listener its own kind of message", () => {
    const w = world();
    const [bars, sizes]: [LiveBar[], number[]] = [[], []];
    w.live.stats((m) => sizes.push(m.size));
    w.live.bars("BTC", "5m", (b) => bars.push(b));
    w.last()?.h.open();
    w.last()?.h.message(bar());
    expect([bars.length, sizes]).toEqual([1, []]);
    w.last()?.h.message(JSON.stringify({ channel: "marketStatsV2", stats: [] }));
    expect([bars.length, sizes]).toEqual([1, [0]]);
  });
  // MN-RT-2. Invariant: whatever the network does, prices are called live only when one came within the last 15
  // seconds on the open connection; no more than one connection is ever open; and while anything listens, a
  // connection is open again within 30 seconds of any moment, asking for everything listened to.
  it("MN-RT-2, MN-RT-3: is never called live when it is silent, and always comes back", () => {
    const step = fc.oneof(
      fc.record({ do: fc.constantFrom("open", "price", "junk", "close", "oldPrice", "join", "leave") }),
      fc.record({ do: fc.constant("wait" as const), ms: fc.integer({ min: 0, max: 40_000 }) }),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 60 }), (steps) => {
        const w = world();
        const offs = [w.live.bars("BTC", "5m", () => undefined)];
        let heard: number | null = null;
        let clock = 0;
        const opened = new Set<object>();
        for (const s of steps) {
          const c = w.last();
          if (s.do === "wait" && "ms" in s) { w.pass(s.ms); clock += s.ms; }
          else if (s.do === "open" && c?.open === true && !opened.has(c)) { opened.add(c); c.h.open(); }
          else if (s.do === "price" && c?.open === true && opened.has(c)) { c.h.message(bar()); heard = clock; }
          else if (s.do === "junk") c?.h.message("pong");
          else if (s.do === "oldPrice") w.conns.filter((x) => !x.open).forEach((x) => x.h.message(bar()));
          else if (s.do === "close" && c?.open === true) { c.h.closed(); heard = null; }
          else if (s.do === "join") offs.push(w.live.bars("SOL", "1h", () => undefined));
          else if (s.do === "leave" && offs.length > 1) offs.pop()?.();
          expect(w.live.isLive()).toBe(heard !== null && clock - heard < SILENT_MS);
          expect(w.conns.filter((x) => x.open).length).toBeLessThanOrEqual(1);
        }
        for (let ms = 0; ms < 30_000 && w.last()?.open !== true; ms += 500) w.pass(500);
        expect(w.last()?.open).toBe(true);
        const fresh = w.last();
        if (fresh !== undefined && !opened.has(fresh)) {
          fresh.h.open();
          expect(fresh.sent).toHaveLength(offs.length > 1 ? 2 : 1);
        }
        for (const c of w.conns) for (const t of c.sent) expect(t).toMatch(/^\{"type":"(un)?subscribe","subscription":\{"channel":"candles","symbol":"(BTC|SOL)","timeframe":"(5m|1h)"\}\}$/);
      }),
      { numRuns: 300 },
    );
  });
  it("waits longer each time it fails, up to half a minute, and tells who watches", () => {
    const w = world();
    let told = 0;
    w.live.onLive(() => (told += 1));
    w.live.bars("BTC", "5m", () => undefined);
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      w.last()?.h.closed();
      const n = w.conns.length;
      let ms = 0;
      while (w.conns.length === n) { w.pass(500); ms += 500; }
      waits.push(ms);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    w.last()?.h.open();
    w.last()?.h.message(bar());
    w.last()?.h.message(bar());
    expect(told).toBe(1);
    w.last()?.h.closed();
    expect(told).toBe(2);
    w.pass(1_000);
    expect(w.last()?.open).toBe(true);
  });
});
