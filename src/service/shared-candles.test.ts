import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Candle, Timeframe } from "../model/venue.js";
import { fixedClock } from "../platform/clock.js";
import { newSpare } from "./market-store.js";
import { SHARE_MS, sharedCandles, STALE_MS } from "./shared-candles.js";

const HOUR = 3_600_000;
const T0 = 20_000 * 24 * HOUR;
/** A venue whose last bar is still forming: its close is the time of asking. */
function venueAt(clock: { now(): number }) {
  const v = {
    calls: 0,
    down: false,
    candles: (_s: string, _t: Timeframe, from: number, to: number): Promise<Candle[]> => {
      v.calls += 1;
      if (v.down) return Promise.reject(new Error("maintenance"));
      const out: Candle[] = [];
      for (let time = Math.ceil(from / HOUR) * HOUR; time < to; time += HOUR) {
        const close = BigInt(Math.min(clock.now(), time + HOUR));
        out.push({ time, open: BigInt(time), high: close, low: BigInt(time), close });
      }
      return Promise.resolve(out);
    },
  };
  return v;
}
const start = () => {
  const clock = fixedClock(T0 + 1_000);
  return { clock, venue: venueAt(clock) };
};
const from = T0 - 5 * HOUR;

describe("prices shared by everyone on one server", () => {
  it("MN-ST-6: ten people opening one chart cost one request, and the next one is asked 20 seconds later", async () => {
    const { clock, venue } = start();
    const s = sharedCandles(venue, clock, () => true);
    for (let i = 0; i < 10; i += 1) await s.candles("SOL", "1h", from, clock.now() + 1);
    expect(venue.calls).toBe(1);
    clock.advance(SHARE_MS - 1);
    await s.candles("SOL", "1h", from, clock.now() + 1);
    expect(venue.calls).toBe(1);
    clock.advance(1);
    await s.candles("SOL", "1h", from, clock.now() + 1);
    expect(venue.calls).toBe(2);
    await s.candles("ETH", "1h", from, clock.now() + 1);
    await s.candles("SOL", "1h", from - HOUR, clock.now() + 1);
    expect(venue.calls).toBe(4);
  });

  it("gives a recent answer when Garuda fails or the ceiling is reached, and an error once it is too old", async () => {
    for (const why of ["down", "ceiling"] as const) {
      const { clock, venue } = start();
      let spare = true;
      const s = sharedCandles(venue, clock, () => spare);
      const first = await s.candles("SOL", "1h", from, clock.now() + 1);
      venue.down = why === "down";
      spare = why === "down";
      clock.advance(STALE_MS - 1);
      expect(await s.candles("SOL", "1h", from, clock.now() + 1)).toEqual(first);
      clock.advance(1);
      await expect(s.candles("SOL", "1h", from, clock.now() + 1)).rejects.toThrow(why === "down" ? "maintenance" : "try again in a minute");
    }
  });

  it("MN-ST-6: asks again once the hour turns, however recent the last answer", async () => {
    const clock = fixedClock(T0 + HOUR - 1_000);
    const venue = venueAt(clock);
    const s = sharedCandles(venue, clock, () => true);
    const before = await s.candles("SOL", "1h", from, clock.now() + 1);
    expect(before.at(-1)).toMatchObject({ time: T0, close: BigInt(T0 + HOUR - 1_000) });
    clock.advance(2_000);
    const after = await s.candles("SOL", "1h", from, clock.now() + 1);
    expect(after.find((c) => c.time === T0)?.close).toBe(BigInt(T0 + HOUR));
  });

  it("never gives a bar from before the asked start", async () => {
    const { clock, venue } = start();
    const s = sharedCandles(venue, clock, () => true);
    expect((await s.candles("SOL", "1h", from, clock.now() + 1))[0]?.time).toBe(from);
    expect((await s.candles("SOL", "1h", from + 1, clock.now() + 1))[0]?.time).toBe(from + HOUR);
  });

  // Invariants: over any series of questions, (1) the answer holds exactly the bars asked for,
  // (2) every bar that has closed by then has its final close, (3) no answer is older than
  // STALE_MS, and (4) Garuda is never asked more often than the ceiling allows.
  it("MN-ST-6: never passes off a forming bar as closed and never goes over its ceiling", async () => {
    const step = fc.record({ wait: fc.integer({ min: 0, max: 2 * HOUR }), quick: fc.boolean(), symbol: fc.constantFrom("SOL", "ETH", "BTC"), back: fc.integer({ min: 1, max: 1_000 * HOUR }), down: fc.boolean() });
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 12 }), fc.array(step, { maxLength: 60 }), async (ceiling, steps) => {
        const { clock, venue } = start();
        const asked: number[] = [];
        const counted = { candles: (...a: Parameters<typeof venue.candles>) => (asked.push(clock.now()), venue.candles(...a)) };
        const s = sharedCandles(counted, clock, newSpare(clock, ceiling));
        for (const q of steps) {
          clock.advance(q.quick ? q.wait % 30_000 : q.wait);
          venue.down = q.down;
          const now = clock.now();
          const since = q.quick ? from : now - q.back;
          const got = await s.candles(q.symbol, "1h", since, now + 1).catch(() => null);
          if (got === null) continue;
          const want: number[] = [];
          for (let t = Math.ceil(since / HOUR) * HOUR; t <= now; t += HOUR) want.push(t);
          expect(got.map((c) => c.time)).toEqual(want);
          for (const c of got) {
            if (c.time + HOUR <= now) expect(c.close).toBe(BigInt(c.time + HOUR));
            else expect(now - Number(c.close)).toBeLessThan(STALE_MS);
          }
        }
        for (const at of asked) expect(asked.filter((x) => x > at - 60_000 && x <= at).length).toBeLessThanOrEqual(ceiling);
      }),
      { numRuns: 300 },
    );
  });
});
