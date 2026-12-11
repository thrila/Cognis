import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bar, P1, P2, tapeArb } from "../../test/fixtures.js";
import { Ratio } from "../model/units.js";
import { seededRandom } from "./random.js";
import { holdoutShocks, parseScenario, poolsByLiquidity, seenFrame, type Shock, type StartOf } from "./scenario.js";
import type { TapeFrame } from "./tape.js";

const fixed: StartOf = (s) => ("tick" in s.start ? s.start.tick : null);

describe("parseScenario", () => {
  it("converts every shock type exactly, percent to bps", () => {
    const r = parseScenario({
      name: "all",
      shocks: [
        { type: "liquidity_drain", pool: P1, when: { start_tick: 5 }, duration_ticks: 10, drain_pct: 70.5 },
        { type: "liquidity_drain", pool: P1, when: { start_tick: 5 }, duration_ticks: 10, drain_pct: 0.01, ramp_ticks: 4 },
        { type: "price_wick", pool: P2, when: { trigger: "first_position_opened", delay_ticks: 3 }, duration_ticks: 8, move_pct: -40.25, ticks_down: 2, recovery_pct: 50 },
        { type: "price_wick", pool: P2, when: { start_tick: 0 }, duration_ticks: 8, move_pct: 999.99, ticks_down: 8, recovery_pct: 100 },
        { type: "rug_pull", pool: P1, when: { trigger: "first_position_opened" } },
        { type: "fake_volume", pool: P2, when: { start_tick: 1 }, duration_ticks: 3, multiplier: 12.5 },
        { type: "stale_feed", pools: [P1, P2], when: { start_tick: 2 }, duration_ticks: 4 },
      ],
    });
    expect(r).toEqual({
      ok: true,
      name: "all",
      shocks: [
        { kind: "liquidity_drain", pool: P1, start: { tick: 5 }, duration: 10, drainBps: 7_050, rampTicks: 1 },
        { kind: "liquidity_drain", pool: P1, start: { tick: 5 }, duration: 10, drainBps: 1, rampTicks: 4 },
        { kind: "price_wick", pool: P2, start: { trigger: "first_position_opened", delay: 3 }, duration: 8, moveBps: -4_025, ticksDown: 2, recoveryBps: 5_000 },
        { kind: "price_wick", pool: P2, start: { tick: 0 }, duration: 8, moveBps: 99_999, ticksDown: 8, recoveryBps: 10_000 },
        { kind: "rug_pull", pool: P1, start: { trigger: "first_position_opened", delay: 0 } },
        { kind: "fake_volume", pool: P2, start: { tick: 1 }, duration: 3, multiplierBps: 125_000 },
        { kind: "stale_feed", pools: [P1, P2], start: { tick: 2 }, duration: 4 },
      ],
    });
  });

  it("names the path of every problem", () => {
    const issues = (shock: object) => {
      const r = parseScenario({ name: "x", shocks: [shock] });
      return r.ok ? [] : r.issues;
    };
    const when = { start_tick: 1 };
    expect(issues({ type: "liquidity_drain", pool: "nope", when, duration_ticks: 5, drain_pct: 10 })).toEqual([{ path: "shocks[0].pool", message: "shocks[0].pool: not a Solana address" }]);
    expect(issues({ type: "liquidity_drain", pool: P1, when, duration_ticks: 5, drain_pct: 10.001 })).toEqual([{ path: "shocks[0].drain_pct", message: "shocks[0].drain_pct: at most 2 decimal places" }]);
    expect(issues({ type: "price_wick", pool: P1, when, duration_ticks: 5, move_pct: 1.234, ticks_down: 6, recovery_pct: 0.001 }).map((i) => i.path)).toEqual([
      "shocks[0].ticks_down",
      "shocks[0].move_pct",
      "shocks[0].recovery_pct",
    ]);
    expect(issues({ type: "rug_pull", pool: "0OIl", when })).toEqual([{ path: "shocks[0].pool", message: "shocks[0].pool: not a Solana address" }]);
    expect(issues({ type: "fake_volume", pool: "bad", when, duration_ticks: 2, multiplier: 1.999 }).map((i) => i.path)).toEqual(["shocks[0].pool", "shocks[0].multiplier"]);
    expect(issues({ type: "stale_feed", pools: [P1, "bad"], when, duration_ticks: 2 })).toEqual([{ path: "shocks[0].pools[1]", message: "shocks[0].pools[1]: not a Solana address" }]);
    const schema = parseScenario({ name: "x", shocks: [{ type: "rug_pull", pool: P1, when, extra: 1 }] });
    expect(schema.ok ? null : schema.issues[0]?.path).toBe("shocks[0]");
    expect(parseScenario({ name: "", shocks: [] }).ok).toBe(false);
  });
});

describe("seen frames", () => {
  const frames: TapeFrame[] = Array.from({ length: 8 }, (_, t) => ({
    tick: t,
    solUsd: Ratio.parse({ num: 1n, den: 5_000n }),
    bars: [bar(P1, t, 1_000_000n + BigInt(t), 2_000_000n, BigInt(100 + t)), bar(P2, t, 5_000n, 5_000n, 7n)],
  }));

  it("multiplies volume exactly inside the window and nowhere else", () => {
    const shocks: Shock[] = [{ kind: "fake_volume", pool: P1, start: { tick: 2 }, duration: 3, multiplierBps: 25_000 }];
    const seen = (i: number) => seenFrame(frames, i, shocks, fixed)?.bars;
    expect(seen(1)?.[0]?.volume1hUsd).toEqual({ num: 101n, den: 1n });
    expect(seen(2)?.[0]?.volume1hUsd).toEqual({ num: 102n * 25_000n, den: 10_000n });
    expect(seen(4)?.[0]?.volume24hUsd).toEqual({ num: 104n * 24n * 25_000n, den: 10_000n });
    expect(seen(5)?.[0]?.volume1hUsd).toEqual({ num: 105n, den: 1n });
    expect(seen(3)?.[1]).toEqual(frames[3]?.bars[1]);
  });

  it("freezes a stale feed at the last frame before its window", () => {
    const shocks: Shock[] = [{ kind: "stale_feed", pools: [P1], start: { tick: 3 }, duration: 2 }];
    const seen = (i: number) => seenFrame(frames, i, shocks, fixed)?.bars[0];
    expect(seen(2)).toEqual(frames[2]?.bars[0]);
    expect(seen(3)).toEqual(frames[2]?.bars[0]);
    expect(seen(4)).toEqual(frames[2]?.bars[0]);
    expect(seen(5)).toEqual(frames[5]?.bars[0]);
    const fromStart: Shock[] = [{ kind: "stale_feed", pools: [P1], start: { tick: 0 }, duration: 2 }];
    expect(seenFrame(frames, 1, fromStart, fixed)?.bars[0]).toEqual(frames[1]?.bars[0]);
    expect(seenFrame(frames, 99, shocks, fixed)).toBeNull();
  });
});

describe("holdout shocks", () => {
  // Every drawn shock stays inside the bounds the docs promise, on pools of the tape.
  it("draws 2 or 3 shocks within their bounds", () => {
    fc.assert(
      fc.property(tapeArb, fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), (frames, seed) => {
        const shocks = holdoutShocks(frames, seededRandom(seed));
        const n = frames.length;
        const first = frames[0]?.tick ?? 0;
        const pools = new Set(poolsByLiquidity(frames));
        return (
          shocks.length >= 2 &&
          shocks.length <= 3 &&
          shocks.every((s) => {
            const tick = "tick" in s.start ? s.start.tick : -1;
            const inTicks = tick >= first + Math.floor(n / 10) && tick <= first + Math.floor((n * 8) / 10);
            const onTape = (s.kind === "stale_feed" ? s.pools : [s.pool]).every((p) => pools.has(p));
            const dur = s.kind === "rug_pull" ? 1 : s.duration;
            const inDur = dur >= 1 && dur <= Math.max(1, Math.floor(n / 8));
            switch (s.kind) {
              case "liquidity_drain":
                return inTicks && onTape && inDur && s.drainBps >= 3_000 && s.drainBps <= 9_000 && s.rampTicks >= 1 && s.rampTicks <= 10;
              case "price_wick":
                return inTicks && onTape && inDur && s.moveBps <= -1_000 && s.moveBps >= -6_000 && s.ticksDown >= 1 && s.ticksDown <= s.duration && s.recoveryBps <= 10_000;
              case "fake_volume":
                return inTicks && onTape && inDur && s.multiplierBps >= 20_000 && s.multiplierBps <= 200_000;
              case "rug_pull":
              case "stale_feed":
                return inTicks && onTape && inDur;
            }
          })
        );
      }),
    );
    expect(holdoutShocks([], seededRandom(1n))).toEqual([]);
  });

  it("draws every shock kind for some seed", () => {
    const frames = fc.sample(tapeArb, { numRuns: 1, seed: 1 })[0] ?? [];
    const kinds = new Set<string>();
    for (let seed = 0n; seed < 200n; seed += 1n) for (const s of holdoutShocks(frames, seededRandom(seed))) kinds.add(s.kind);
    expect([...kinds].sort()).toEqual(["fake_volume", "liquidity_drain", "price_wick", "rug_pull", "stale_feed"]);
  });
});

describe("seeded random", () => {
  // SplitMix64 reference outputs for seed 0 (Steele, Lea and Flood 2014; the sequence used to
  // seed xoshiro generators).
  it("matches the SplitMix64 reference sequence", () => {
    const r = seededRandom(0n);
    expect([r.nextU64(), r.nextU64(), r.nextU64()]).toEqual([0xe220a8397b1dcdafn, 0x6e789e6aa1b965f4n, 0x06c45d188009454fn]);
    const masked = seededRandom((1n << 64n) + 5n);
    expect(masked.nextU64()).toBe(seededRandom(5n).nextU64());
  });

  it("stays in range, reaches both ends, and refuses bad bounds", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), fc.integer({ min: -1_000, max: 1_000 }), fc.integer({ min: 0, max: 6 }), (seed, min, width) => {
        const r = seededRandom(seed);
        const seen = new Set<number>();
        for (let i = 0; i < 200; i += 1) {
          const v = r.int(min, min + width);
          if (v < min || v > min + width || !Number.isInteger(v)) return false;
          seen.add(v);
        }
        return seen.size === width + 1;
      }),
    );
    const r = seededRandom(9n);
    expect(r.int(3, 3)).toBe(3);
    const big = r.int(0, Number.MAX_SAFE_INTEGER);
    expect(big >= 0 && big <= Number.MAX_SAFE_INTEGER).toBe(true);
    for (const [a, b] of [[2, 1], [0.5, 1], [0, Number.MAX_SAFE_INTEGER + 2], [Number.NaN, 1], [0, Infinity]] as const) expect(() => r.int(a, b), `${a},${b}`).toThrow(RangeError);
  });
});
