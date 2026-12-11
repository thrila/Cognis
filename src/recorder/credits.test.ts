import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PoolId } from "../model/units.js";
import { CreditMeter, MAX_SUBSCRIPTIONS_PER_CHANNEL, planDrops, planSockets, projectMonthly, WINDOW_MS } from "./credits.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const poolArb = fc.string({ unit: fc.constantFrom(...ALPHABET.split("")), minLength: 32, maxLength: 44 }).map((s) => PoolId.parse(s));
const DISTINCT = [...new Set(fc.sample(poolArb, { numRuns: 400, seed: 5 }))].slice(0, 300);
const usageArb = fc.uniqueArray(fc.tuple(poolArb, fc.bigInt({ min: 0n, max: 100_000n })), { selector: ([p]) => p, maxLength: 15 });

describe("credit budget (MN-TR-4)", () => {
  it("never leave the projection over budget without dropping pools, quietest first, and drop no more than needed", () => {
    fc.assert(
      fc.property(usageArb, fc.bigInt({ min: 0n, max: 10_000n }), fc.bigInt({ min: 0n, max: 10n ** 9n }), (usage, rest, budget) => {
        const perPool = new Map(usage);
        const plan = planDrops(perPool, rest, budget);
        const kept = usage.filter(([p]) => !plan.drop.includes(p));
        const spent = rest + kept.reduce((s, [, t]) => s + t, 0n);
        expect(plan.projected).toBe(projectMonthly(spent));
        // Over budget only when every pool is already gone.
        if (plan.projected > budget) expect(kept).toEqual([]);
        // Quietest first: no kept pool is quieter than a dropped one.
        const maxDropped = plan.drop.reduce((m, p) => (perPool.get(p) ?? 0n) > m ? (perPool.get(p) ?? 0n) : m, -1n);
        for (const [, t] of kept) expect(t >= maxDropped).toBe(true);
        // Minimal: keeping the last dropped pool would have been over budget.
        const last = plan.drop.at(-1);
        if (last !== undefined) expect(projectMonthly(spent + (perPool.get(last) ?? 0n)) > budget).toBe(true);
      }),
      { numRuns: 1_000 },
    );
  });

  it("count the last hour of messages and REST calls, and forget older ones", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ pool: fc.option(poolArb, { nil: null }), ago: fc.integer({ min: 0, max: 2 * WINDOW_MS }) }), { maxLength: 200 }),
        fc.integer({ min: 2 * WINDOW_MS, max: 10 ** 12 }),
        (events, now) => {
          const meter = new CreditMeter();
          for (const e of events) {
            if (e.pool === null) meter.restCall(now - e.ago);
            else meter.message(e.pool, now - e.ago);
          }
          // Oracle: minute buckets newer than the one an hour back.
          const oldest = Math.floor((now - WINDOW_MS) / 60_000);
          const inWindow = events.filter((e) => Math.floor((now - e.ago) / 60_000) > oldest);
          const w = meter.window(now);
          expect(w.rest).toBe(BigInt(inWindow.filter((e) => e.pool === null).length) * 10n);
          const expected = new Map<string, bigint>();
          for (const e of inWindow) if (e.pool !== null) expected.set(e.pool, (expected.get(e.pool) ?? 0n) + 1n);
          expect(new Map(w.perPool)).toEqual(expected);
        },
      ),
    );
  });

  it("project a month from one hour, rounding up", () => {
    expect(projectMonthly(10n)).toBe(7_200n); // 1 credit an hour is 720 credits a month
    expect(projectMonthly(0n)).toBe(0n);
  });
});

describe("subscriptions (MN-TR-7)", () => {
  it("never put more than 100 pools per channel on one socket, and subscribe every pool once", () => {
    fc.assert(
      // Up to 450 picks from 300 distinct pools: well past 100 per socket, with repeats.
      fc.property(fc.array(fc.integer({ min: 0, max: 299 }), { maxLength: 450, size: "max" }), (picks) => {
        const pools = picks.flatMap((i) => DISTINCT.slice(i, i + 1));
        const sockets = planSockets(pools);
        for (const s of sockets) expect(s.pools.length).toBeLessThanOrEqual(MAX_SUBSCRIPTIONS_PER_CHANNEL);
        const all = sockets.flatMap((s) => s.pools);
        expect(all.length).toBe(new Set(all).size);
        expect(new Set(all)).toEqual(new Set(pools));
        expect(DISTINCT).toHaveLength(300);
      }),
      { numRuns: 200 },
    );
  });
});
