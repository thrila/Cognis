import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGaruda, HOUR, TIERS } from "../../test/fake-garuda.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { MarketStoreDao } from "../repository/market-store.js";
import type { Candle, Timeframe } from "../model/venue.js";
import { fixedClock } from "../platform/clock.js";
import { MAX_BARS_PER_CALL, newGaruda } from "../platform/garuda.js";
import { HISTORY_BARS, MarketStore, newSpare, VolumePending } from "./market-store.js";

const START = 20_000 * 86_400_000;
/** The venue's whole history: one bar an hour from START, a few of them missing. */
const bar = (time: number): Candle => {
  const n = BigInt(time / HOUR);
  return { time, open: n, high: n + 5n, low: n - 5n, close: n + 1n };
};
const missing = (time: number): boolean => (time / HOUR) % 97 === 0;
const history = (from: number, to: number): Candle[] => {
  const out: Candle[] = [];
  for (let t = Math.max(START, Math.ceil(from / HOUR) * HOUR); t < to; t += HOUR) if (!missing(t)) out.push(bar(t));
  return out;
};

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
beforeEach(() => {
  db = sqliteDb();
  clock = fixedClock(START + 3_000 * HOUR + 1_234);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

const source = { candles: (_s: string, _t: Timeframe, from: number, to: number) => Promise.resolve(history(from, to)) };
const storeOn = (venue = source, over: TestDb = db, spare?: () => boolean): MarketStore => {
  const g = new FakeGaruda(clock);
  return new MarketStore(new MarketStoreDao(over), { rules: g.rules, markets: g.markets, window: (s, t) => venue.candles(s, t, clock.now() - 2_160 * HOUR, clock.now()) }, venue, clock, spare);
};
const kept = async (over = db): Promise<{ time: number; close: string }[]> => {
  let csv = "";
  const s = storeOn(source, over);
  for await (const part of s.csv("SOL", "1h", 0, Number.MAX_SAFE_INTEGER, String)) csv += part;
  return csv
    .trim()
    .split("\n")
    .slice(1)
    .map((l) => ({ time: Date.parse(l.split(",")[0] ?? ""), close: l.split(",")[4] ?? "" }));
};
/** Every stored bar is right and closed, none is there twice, and none is skipped inside the range. */
const sound = (rows: { time: number; close: string }[], now: number): void => {
  const first = rows[0]?.time;
  const last = rows.at(-1)?.time;
  if (first === undefined || last === undefined) return;
  expect(last + HOUR).toBeLessThanOrEqual(now);
  expect(rows).toEqual(history(first, last + 1).map((c) => ({ time: c.time, close: String(c.close) })));
};

describe("reading the newest bars", () => {
  it("MN-ST-6: charts and backtests read them from the shared source; filling asks Garuda itself", async () => {
    let direct = 0;
    let shared = 0;
    const count = (add: () => void) => ({ candles: (...a: Parameters<typeof source.candles>) => (add(), source.candles(...a)) });
    const venue = count(() => (direct += 1));
    const g = new FakeGaruda(clock);
    const s = new MarketStore(new MarketStoreDao(db), { rules: g.rules, markets: g.markets, window: () => Promise.reject(new Error("not needed")) }, venue, clock, undefined, count(() => (shared += 1)));
    for (let i = 0; i < 12; i += 1) await s.fillOne("SOL", "1h");
    expect([direct > 0, shared]).toEqual([true, 0]);
    clock.advance(3 * HOUR);
    direct = 0;
    await s.history("SOL", "1h");
    await s.latest("SOL", "1h", 100, null);
    await s.latest("ETH", "1h", 100, null);
    expect([direct, shared]).toEqual([0, 3]);
  });
});

describe("filling", () => {
  it("MN-ST-1, MN-ST-2: reaches the start of history, then keeps up", async () => {
    const s = storeOn();
    for (let i = 0; i < 12; i += 1) await s.fillOne("SOL", "1h");
    expect(await s.fillOne("SOL", "1h")).toBe("idle");
    let rows = await kept();
    expect(rows[0]?.time).toBe(START + HOUR * (missing(START) ? 1 : 0));
    sound(rows, clock.now());
    const before = rows.length;
    clock.advance(300 * HOUR);
    expect(await s.fillOne("SOL", "1h")).toBe("stored");
    rows = await kept();
    expect(rows.length).toBeGreaterThan(before + 280);
    sound(rows, clock.now());
  });

  it("MN-ST-1: never stores the bar that is still forming, even at the start", async () => {
    await storeOn().fillOne("SOL", "1h");
    const last = (await kept()).at(-1)?.time ?? 0;
    expect(last + HOUR).toBeLessThanOrEqual(clock.now());
    expect(last + 2 * HOUR).toBeGreaterThan(clock.now());
  });

  it("asks again for a bar Garuda was late with", async () => {
    let late = true;
    const slow = { candles: async (s: string, t: Timeframe, from: number, to: number) => (await source.candles(s, t, from, to)).filter((c) => !late || c.time < START + 2_997 * HOUR) };
    const s = storeOn(slow);
    await s.fillOne("SOL", "1h");
    late = false;
    clock.advance(300 * HOUR);
    await s.fillOne("SOL", "1h");
    sound(await kept(), clock.now());
  });

  it("MN-ST-2: holds when two fillers race and requests finish in any order", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: 1, max: 4 }), async (sched, rounds) => {
        const own = sqliteDb();
        const racing = { candles: (s: string, t: Timeframe, from: number, to: number) => sched.schedule(source.candles(s, t, from, to)) };
        const work = async (): Promise<void> => {
          for (let i = 0; i < rounds; i += 1) await storeOn(racing, own).fillOne("SOL", "1h");
        };
        await sched.waitFor(Promise.all([work(), work(), work()]));
        const rows = await kept(own);
        expect(rows.length).toBeGreaterThan(0);
        sound(rows, clock.now());
        own.close();
      }),
      { numRuns: 25 },
    );
  });

  it("MN-ST-2: a crash at either write leaves the page and the series together", async () => {
    for (const after of [0, 1]) {
      const s = storeOn();
      await s.fillOne("SOL", "1h");
      const was = await kept();
      db.failNextBatchAfter(after);
      await expect(s.fillOne("SOL", "1h")).rejects.toThrow("injected crash");
      expect(await kept()).toEqual(was);
      await s.fillOne("SOL", "1h");
      sound(await kept(), clock.now());
    }
  });

  it("spends no more than its budget, and one bad market does not stop the rest", async () => {
    let asked = 0;
    const s = storeOn({ candles: (sym, t, from, to) => ((asked += 1), t === "1h" ? Promise.reject(new Error("no")) : source.candles(sym, t, from, to)) });
    expect(await s.fill(3)).toBe(3);
    expect(asked).toBe(3);
    await s.fill(6);
    expect((await s.totals()).map((x) => x.timeframe)).toContain("5m");
  });
});

describe("lengthening a backtest's history", () => {
  it("fetches older bars when the store is short, and not again once it has them", async () => {
    clock.advance(2_000 * HOUR);
    let asked = 0;
    const venue = { candles: (s: string, t: Timeframe, from: number, to: number) => ((asked += 1), source.candles(s, t, from, to)) };
    const s = storeOn(venue, db, () => true);
    const got = await s.history("SOL", "1h");
    // One bar in 97 is missing at the source.
    expect(got.length).toBeGreaterThan(HISTORY_BARS * 0.97);
    expect(got.map((c) => c.time)).toEqual(history(got[0]?.time ?? 0, clock.now()).map((c) => c.time));
    asked = 0;
    await s.history("SOL", "1h");
    expect(asked).toBe(1);
  });

  it("still tests on Garuda's own window when lengthening fails or is not allowed", async () => {
    const short = history(clock.now() - 2_160 * HOUR, clock.now()).length;
    expect((await storeOn(source, db, () => false).history("SOL", "1h")).length).toBe(short);
    let first = true;
    const flaky = { candles: (s: string, t: Timeframe, from: number, to: number) => (first ? ((first = false), Promise.reject(new Error("no"))) : source.candles(s, t, from, to)) };
    expect((await storeOn(flaky, db, () => true).history("SOL", "1h")).length).toBe(short);
  });

  // MN-ST-5: in any minute, over any pattern of asking, no more than the ceiling is granted.
  it("MN-ST-5: never grants more than its ceiling in any minute", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), fc.array(fc.integer({ min: 0, max: 90_000 }), { maxLength: 200 }), (ceiling, waits) => {
        const c = fixedClock(START);
        const spare = newSpare(c, ceiling);
        const granted: number[] = [];
        for (const w of waits) {
          c.advance(w);
          const free = granted.filter((g) => c.now() - g < 60_000).length < ceiling;
          expect(spare()).toBe(free);
          if (free) granted.push(c.now());
        }
      }),
    );
  });
});

describe("reading", () => {
  it("joins stored bars to Garuda's newest without a gap or a repeat, and works without Garuda", async () => {
    let up = true;
    const venue = { candles: (s: string, t: Timeframe, from: number, to: number) => (up ? source.candles(s, t, from, to) : Promise.reject(new Error("down"))) };
    const s = storeOn(venue);
    for (let i = 0; i < 8; i += 1) await s.fillOne("SOL", "1h");
    clock.advance(20 * HOUR);
    const full = await s.history("SOL", "1h");
    expect(full).toEqual(history(clock.now() - 3_000 * HOUR, clock.now()));
    expect(await s.latest("SOL", "1h", 100, null)).toEqual(full.filter((c) => c.time > clock.now() - 100 * HOUR));
    expect(await s.latest("SOL", "1h", 50, START + 500 * HOUR)).toEqual(history(START + 450 * HOUR, START + 500 * HOUR));
    up = false;
    expect((await s.history("SOL", "1h")).length).toBeGreaterThan(2_900);
    expect((await s.latest("SOL", "1h", 100, null)).length).toBeGreaterThan(70);
  });

  it("tests on stored bars when Garuda does not answer, but not on a handful", async () => {
    let up = true;
    const venue = { candles: (s: string, t: Timeframe, from: number, to: number) => (up ? source.candles(s, t, from, to) : Promise.reject(new Error("down"))) };
    const s = storeOn(venue);
    up = false;
    await expect(s.history("SOL", "1h")).rejects.toThrow("down");
    up = true;
    await s.fillOne("SOL", "1h");
    up = false;
    expect((await s.history("SOL", "1h")).length).toBeGreaterThan(800);
  });

  it("uses Garuda's own window until the store holds more", async () => {
    const s = storeOn();
    await s.fillOne("SOL", "1h");
    expect((await s.history("SOL", "1h")).length).toBeGreaterThan(2_100);
  });

  it("MN-ST-4: a kept copy of the rules says when it was saved", async () => {
    const g = new FakeGaruda(clock);
    const s = new MarketStore(new MarketStoreDao(db), { rules: g.rules, markets: g.markets, window: () => Promise.resolve([]) }, source, clock);
    g.down = true;
    await expect(s.rules()).rejects.toThrow("maintenance");
    g.down = false;
    const at = clock.now();
    expect(await s.rules()).toEqual({ value: TIERS, at, current: true });
    await s.markets();
    clock.advance(5 * HOUR);
    g.down = true;
    expect(await s.rules()).toEqual({ value: TIERS, at, current: false });
    expect(await s.markets()).toMatchObject({ at, current: false });
  });

  it("MN-ST-3: refuses to ask Garuda for more bars than it answers truthfully", async () => {
    let sent = 0;
    const g = newGaruda(() => ((sent += 1), Promise.resolve({ status: 200, text: () => Promise.resolve('{"candles":[]}') })));
    await expect(g.candles("SOL", "1h", 0, (MAX_BARS_PER_CALL + 1) * HOUR)).rejects.toThrow("at once");
    expect(sent).toBe(0);
    await g.candles("SOL", "1h", 0, MAX_BARS_PER_CALL * HOUR).catch(() => undefined);
    expect(sent).toBe(1);
  });
});

describe("the bars of a range again", () => {
  // Invariant: a range gives the same bars as the venue has for it, whether or not they are stored yet.
  it("are the same from the store and from the venue", async () => {
    const [from, to] = [START + 2_000 * HOUR, START + 2_400 * HOUR];
    const asked: number[] = [];
    const venue = { candles: (s: string, t: Timeframe, a: number, b: number) => (asked.push(a), source.candles(s, t, a, b)) };
    expect(await storeOn(venue, db, () => false).range("SOL", "1h", from, to)).toEqual(history(from, to));
    const s = storeOn(venue);
    for (let i = 0; i < 12; i += 1) await s.fillOne("SOL", "1h");
    asked.length = 0;
    expect(await s.range("SOL", "1h", from, to)).toEqual(history(from, to));
    // Stored: no request at all.
    expect(asked).toEqual([]);
    // The newest bars are not in the store yet.
    clock.advance(20 * HOUR);
    const late = START + 3_010 * HOUR;
    expect(await s.range("SOL", "1h", from, late)).toEqual(history(from, late));
  });
});

describe("volumes for pages stored without them", () => {
  /** The same venue, saying what traded: bar n traded n. */
  const loud = { candles: async (s: string, t: Timeframe, from: number, to: number) => (await source.candles(s, t, from, to)).map((c): Candle => ({ ...c, volume: BigInt(c.time / HOUR) })) };
  const old = async (over: TestDb = db): Promise<void> => {
    for (let i = 0; i < 5; i += 1) await storeOn(source, over).fillOne("SOL", "1h");
    await over.prepare("UPDATE candle_pages SET volumes = NULL").run();
  };
  const right = (bars: readonly Candle[]): boolean => bars.length > 0 && bars.every((c) => c.volume === BigInt(c.time / HOUR));
  const data = async (over: TestDb = db): Promise<unknown> => (await over.prepare("SELECT first, last, bars, data FROM candle_pages ORDER BY first").all()).results;

  it("MN-ST-1: are asked for once and kept beside prices that do not change", async () => {
    await old();
    const before = await data();
    let asked = 0;
    const venue = { candles: (...a: Parameters<typeof loud.candles>) => ((asked += 1), loud.candles(...a)) };
    const s = storeOn(venue, db, () => true);
    expect((await s.history("SOL", "1h")).some((c) => c.volume === undefined)).toBe(true);
    expect(right(await s.history("SOL", "1h", true))).toBe(true);
    expect(await data()).toEqual(before);
    asked = 0;
    expect(right(await s.history("SOL", "1h", true))).toBe(true);
    // Only the newest bars, which are never stored while they wait.
    expect(asked).toBe(1);
  });
  it("MN-WL-1: refuses a history that is only partly ready, and finishes it on a later call", async () => {
    await old();
    let left = 1;
    const s = storeOn(loud, db, () => (left -= 1) >= 0);
    await expect(s.history("SOL", "1h", true)).rejects.toBeInstanceOf(VolumePending);
    left = 100;
    expect(right(await s.history("SOL", "1h", true))).toBe(true);
    // A venue that is down leaves nothing half written.
    await db.prepare("UPDATE candle_pages SET volumes = NULL").run();
    await expect(storeOn({ candles: () => Promise.reject(new Error("down")) }, db, () => true).history("SOL", "1h", true)).rejects.toBeInstanceOf(VolumePending);
    expect((await db.prepare("SELECT 1 FROM candle_pages WHERE volumes IS NOT NULL").all()).results).toEqual([]);
  });
  it("keeps a bar the venue no longer has as unknown, and does not ask for ever", async () => {
    await old();
    const gone = START + 2_500 * HOUR;
    const s = storeOn({ candles: async (...a: Parameters<typeof loud.candles>) => (await loud.candles(...a)).filter((c) => c.time !== gone) }, db, () => true);
    const without = (await s.history("SOL", "1h", true)).filter((c) => c.volume === undefined).map((c) => c.time);
    expect(without).toEqual([gone]);
  });
  it("are filled by the cron with what its other work leaves", async () => {
    await old();
    for (let i = 0; i < 12; i += 1) await storeOn(loud).fillOne("SOL", "1h");
    const waiting = async (): Promise<number> => (await db.prepare("SELECT 1 FROM candle_pages WHERE volumes IS NULL").all()).results.length;
    const before = await waiting();
    expect(before).toBeGreaterThan(0);
    // One market in four lengths: three are new to the store and go first.
    expect(await storeOn(loud).fill(4)).toBe(4);
    expect(await waiting()).toBe(before - 1);
    for (let i = 0; i < 40 && (await waiting()) > 0; i += 1) await storeOn(loud).fill(6);
    expect(await waiting()).toBe(0);
  });
  // Invariant: however two readers' requests interleave, each page ends with its own volumes and the same prices.
  it("hold when readers race", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (sched) => {
        const own = sqliteDb();
        await old(own);
        const before = await data(own);
        const racing = { candles: (...a: Parameters<typeof loud.candles>) => sched.schedule(loud.candles(...a)) };
        const read = () => storeOn(racing, own, () => true).history("SOL", "1h", true);
        const [a, b] = await sched.waitFor(Promise.all([read(), read()]));
        expect([right(a), right(b)]).toEqual([true, true]);
        expect(await data(own)).toEqual(before);
        own.close();
      }),
      { numRuns: 15 },
    );
  });
  it("are in the download when asked for", async () => {
    const s = storeOn(loud);
    await s.fillOne("SOL", "1h");
    const all = async (volume?: boolean): Promise<string[]> => {
      let csv = "";
      for await (const part of s.csv("SOL", "1h", 0, Number.MAX_SAFE_INTEGER, String, volume)) csv += part;
      return csv.split("\n");
    };
    expect((await all())[0]).toBe("time,open,high,low,close");
    const [head, first] = await all(true);
    expect(head).toBe("time,open,high,low,close,volume");
    expect(first?.split(",")[5]).toBe(String(Date.parse(first?.split(",")[0] ?? "") / HOUR));
  });
});
