import fc from "fast-check";
import { Bps, PoolId, Ratio, TokenAmount } from "../src/model/units.js";
import type { Shock } from "../src/core/scenario.js";
import type { FillSettings } from "../src/core/shadow.js";
import { EXAMPLE_STRATEGY, parseStrategy, type Strategy } from "../src/core/strategy.js";
import type { TapeBar, TapeFrame } from "../src/core/tape.js";

// Shared generators and builders for core tests.

export const P1 = PoolId.parse("So11111111111111111111111111111111111111112");
export const P2 = PoolId.parse("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const POOLS = [P1, P2];
export const one = Ratio.parse({ num: 1n, den: 1n });
export const settings: FillSettings = { delayTicks: 1, decayBps: Bps.parse(5_000), priorityFeeLamports: 0n, sandwich: null };

export const json = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x instanceof Map ? [...x.entries()] : x));

export function bar(pool: PoolId, tick: number, base: bigint, quote: bigint, vol = 1_000n): TapeBar {
  return {
    pool,
    reserveBase: TokenAmount.parse(base),
    reserveQuote: TokenAmount.parse(quote),
    baseDecimals: 6,
    feeBps: Bps.parse(30),
    quoteUsd: one,
    volume1hUsd: { num: vol, den: 1n },
    volume24hUsd: { num: vol * 24n, den: 1n },
    buys: 3,
    sells: 2,
    lastUpdateTick: tick,
  };
}

/** Tapes whose reserves follow a random walk from realistic long-tail sizes. */
export const tapeArb: fc.Arbitrary<TapeFrame[]> = fc
  .record({
    length: fc.integer({ min: 12, max: 60 }),
    start: fc.array(fc.bigInt({ min: 10n ** 9n, max: 10n ** 14n }), { minLength: 4, maxLength: 4 }),
    steps: fc.array(fc.tuple(fc.integer({ min: -300, max: 300 }), fc.integer({ min: -300, max: 300 }), fc.integer({ min: 0, max: 5_000 })), { minLength: 60, maxLength: 60 }),
  })
  .map(({ length, start, steps }) => {
    const r = start.map((v) => v);
    const frames: TapeFrame[] = [];
    for (let t = 0; t < length; t += 1) {
      const [a, b, v] = steps[t] ?? [0, 0, 0];
      r[0] = ((r[0] ?? 1n) * BigInt(10_000 + a)) / 10_000n + 1n;
      r[1] = ((r[1] ?? 1n) * BigInt(10_000 + b)) / 10_000n + 1n;
      r[2] = ((r[2] ?? 1n) * BigInt(10_000 - a)) / 10_000n + 1n;
      r[3] = ((r[3] ?? 1n) * BigInt(10_000 + a + b)) / 10_000n + 1n;
      frames.push({
        tick: t,
        solUsd: Ratio.parse({ num: 1n, den: 5_000n }),
        bars: [bar(P1, t, r[0] ?? 1n, r[1] ?? 1n, BigInt(1_000 + v * t)), bar(P2, t, r[2] ?? 1n, r[3] ?? 1n, BigInt(5_000 + v))],
      });
    }
    return frames;
  });

export const startArb = fc.oneof(
  fc.integer({ min: 0, max: 60 }).map((tick) => ({ tick })),
  fc.integer({ min: 0, max: 5 }).map((delay) => ({ trigger: "first_position_opened" as const, delay })),
);
export const shockArb: fc.Arbitrary<Shock> = fc.oneof(
  fc.record({ pool: fc.constantFrom(P1, P2), start: startArb, duration: fc.integer({ min: 1, max: 30 }), drainBps: fc.integer({ min: 0, max: 9_999 }), rampTicks: fc.integer({ min: 1, max: 10 }) }).map((s): Shock => ({ kind: "liquidity_drain", ...s })),
  fc.record({ pool: fc.constantFrom(P1, P2), start: startArb, duration: fc.integer({ min: 1, max: 30 }), moveBps: fc.integer({ min: -9_999, max: 100_000 }), ticksDown: fc.integer({ min: 1, max: 30 }), recoveryBps: fc.integer({ min: 0, max: 10_000 }) }).map((s): Shock => ({ kind: "price_wick", ...s, ticksDown: Math.min(s.ticksDown, s.duration) })),
  fc.record({ pool: fc.constantFrom(P1, P2), start: startArb }).map((s): Shock => ({ kind: "rug_pull", ...s })),
  fc.record({ pool: fc.constantFrom(P1, P2), start: startArb, duration: fc.integer({ min: 1, max: 30 }), multiplierBps: fc.integer({ min: 10_000, max: 10_000_000 }) }).map((s): Shock => ({ kind: "fake_volume", ...s })),
  fc.record({ pools: fc.subarray(POOLS, { minLength: 1 }), start: startArb, duration: fc.integer({ min: 1, max: 30 }) }).map((s): Shock => ({ kind: "stale_feed", ...s })),
);

export function strategy(overrides: Record<string, unknown> = {}): Strategy {
  const r = parseStrategy({
    ...EXAMPLE_STRATEGY,
    universe: { min_liquidity_usd: 0, max_pools: 2 },
    entry: { any: [{ metric: "volume_1h_change_pct", op: ">", value: 0, ticks: 1 }] },
    ...overrides,
  });
  if (!r.ok) throw new Error(json(r.issues));
  return r.strategy;
}

