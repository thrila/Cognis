import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PoolId, Ratio } from "../model/units.js";
import { bar, json, one, P1, settings, shockArb, strategy, tapeArb } from "../../test/fixtures.js";
import { runReplay, type RunInput } from "./engine.js";
import { seededRandom } from "./random.js";
import { holdoutShocks, parseScenario, PRESETS, presetShocks, realFrame, RUG_KEEP_BPS, type Shock, seenFrame, type StartOf } from "./scenario.js";
import type { Strategy } from "./strategy.js";
import { changePct, metricView, priceUsd, type TapeFrame } from "./tape.js";

const fixedStart = (s: Shock): number | null => ("tick" in s.start ? s.start.tick : null);
const input = (frames: TapeFrame[], shocks: Shock[] = [], s: Strategy = strategy()): RunInput => ({ frames, shocks, strategy: s, settings, startCash: 10_000_000_000n });

describe("scenario shocks", () => {
  // MN-SC-1: outside a shock's pools and tick window, the world is identical to no shocks.
  it("leaves every bar outside a shock's pools and window untouched", () => {
    fc.assert(
      fc.property(tapeArb, fc.array(shockArb, { maxLength: 3 }), (frames, shocks) => {
        const startOf: StartOf = fixedStart;
        for (let i = 0; i < frames.length; i += 1) {
          const frame = frames[i];
          const real = realFrame(frames, i, shocks, startOf);
          const seen = seenFrame(frames, i, shocks, startOf);
          if (frame === undefined || real === null || seen === null) return false;
          for (const [k, original] of frame.bars.entries()) {
            const touched = shocks.some((s) => {
              const start = startOf(s);
              if (start === null || frame.tick < start) return false;
              const pools = s.kind === "stale_feed" ? s.pools : [s.pool];
              const inWindow = s.kind === "rug_pull" || frame.tick - start + 1 <= s.duration;
              return pools.includes(original.pool) && inWindow;
            });
            if (!touched && (json(real.bars[k]) !== json(original) || json(seen.bars[k]) !== json(original))) return false;
          }
        }
        return true;
      }),
      { numRuns: 500 },
    );
  });

  // MN-SC-2 and MN-SC-3: stale feed and fake volume change only what the strategy sees.
  it("never lets stale feed or fake volume change the shadow pools' source", () => {
    const seeOnly = shockArb.filter((s) => s.kind === "stale_feed" || s.kind === "fake_volume");
    fc.assert(
      fc.property(tapeArb, fc.array(seeOnly, { maxLength: 4 }), (frames, shocks) =>
        frames.every((f, i) => json(realFrame(frames, i, shocks, fixedStart)) === json(f)),
      ),
      { numRuns: 500 },
    );
  });

  it("rugs to 2% of quote, freezes a stale feed and multiplies fake volume (hand-worked)", () => {
    const frames: TapeFrame[] = [0, 1, 2, 3].map((t) => ({ tick: t, solUsd: one, bars: [bar(P1, t, 1_000_000n, 1_000_000n + BigInt(t))] }));
    const rug: Shock[] = [{ kind: "rug_pull", pool: P1, start: { tick: 2 } }];
    expect(realFrame(frames, 1, rug, fixedStart)?.bars[0]?.reserveQuote).toBe(1_000_001n);
    expect(realFrame(frames, 3, rug, fixedStart)?.bars[0]?.reserveQuote).toBe((1_000_003n * RUG_KEEP_BPS) / 10_000n);
    const stale: Shock[] = [{ kind: "stale_feed", pools: [P1], start: { tick: 2 }, duration: 5 }];
    const seen3 = seenFrame(frames, 3, stale, fixedStart);
    expect(seen3?.bars[0]?.reserveQuote).toBe(1_000_001n);
    expect(seen3 === null ? null : metricView([seen3], 0, P1)("ticks_since_update", 1)).toEqual({ num: 2n, den: 1n });
    const fake: Shock[] = [{ kind: "fake_volume", pool: P1, start: { tick: 0 }, duration: 1, multiplierBps: 50_000 }];
    const v = seenFrame(frames, 0, fake, fixedStart)?.bars[0]?.volume1hUsd;
    expect(v === undefined ? null : Number(v.num) / Number(v.den)).toBe(5_000);
    expect(seenFrame(frames, 1, fake, fixedStart)?.bars[0]?.volume1hUsd).toEqual({ num: 1_000n, den: 1n });
  });

  it("drains both reserves over the ramp and keeps the price", () => {
    const frames: TapeFrame[] = [0, 1, 2].map((t) => ({ tick: t, solUsd: one, bars: [bar(P1, t, 1_000_000n, 2_000_000n)] }));
    const drain: Shock[] = [{ kind: "liquidity_drain", pool: P1, start: { tick: 0 }, duration: 10, drainBps: 7_000, rampTicks: 2 }];
    expect(realFrame(frames, 0, drain, fixedStart)?.bars[0]).toMatchObject({ reserveBase: 650_000n, reserveQuote: 1_300_000n });
    expect(realFrame(frames, 1, drain, fixedStart)?.bars[0]).toMatchObject({ reserveBase: 300_000n, reserveQuote: 600_000n });
  });

  it("parses scenarios with paths in errors", () => {
    const ok = parseScenario({ name: "x", shocks: [{ type: "rug_pull", pool: P1, when: { trigger: "first_position_opened" } }] });
    expect(ok).toMatchObject({ ok: true, shocks: [{ kind: "rug_pull", start: { trigger: "first_position_opened", delay: 0 } }] });
    const bad = parseScenario({ name: "x", shocks: [{ type: "liquidity_drain", pool: "nope", when: { start_tick: 1 }, duration_ticks: 5, drain_pct: 70.123 }] });
    expect(!bad.ok && bad.issues.map((i) => i.path)).toEqual(["shocks[0].pool", "shocks[0].drain_pct"]);
    const wick = parseScenario({ name: "x", shocks: [{ type: "price_wick", pool: P1, when: { start_tick: 1 }, duration_ticks: 2, move_pct: -40, ticks_down: 3, recovery_pct: 50 }] });
    expect(!wick.ok && wick.issues[0]?.path).toBe("shocks[0].ticks_down");
  });

  it("resolves every preset onto the tape's pools and ticks", () => {
    fc.assert(
      fc.property(tapeArb, (frames) => {
        const last = frames[frames.length - 1]?.tick ?? 0;
        return PRESETS.every((p) => presetShocks(p, frames).every((s) => "tick" in s.start && s.start.tick <= last));
      }),
      { numRuns: 200 },
    );
    expect(presetShocks("calm", [])).toEqual([]);
  });

  it("draws the same holdout for the same seed", () => {
    fc.assert(
      fc.property(tapeArb, fc.bigInt({ min: 0n, max: 2n ** 64n - 1n }), (frames, seed) => {
        const a = holdoutShocks(frames, seededRandom(seed));
        const b = holdoutShocks(frames, seededRandom(seed));
        return json(a) === json(b) && a.length >= 2 && a.length <= 3;
      }),
      { numRuns: 300 },
    );
  });
});

describe("random", () => {
  it("stays within bounds and repeats for a seed", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 2n ** 64n - 1n }), fc.integer({ min: -1000, max: 1000 }), fc.integer({ min: 0, max: 1000 }), (seed, min, span) => {
        const a = seededRandom(seed);
        const b = seededRandom(seed);
        for (let i = 0; i < 20; i += 1) {
          const v = a.int(min, min + span);
          if (v < min || v > min + span || v !== b.int(min, min + span)) return false;
        }
        return true;
      }),
    );
    expect(() => seededRandom(1n).int(2, 1)).toThrow(RangeError);
    expect(seededRandom(0n).nextU64()).toBe(0xe220a8397b1dcdafn);
  });
});

describe("metrics", () => {
  it("computes price per whole token and percent change exactly", () => {
    const b = bar(P1, 0, 2_000_000n, 1_000_000n); // 2 tokens of 6 decimals for 1 USDC
    expect(priceUsd(b)).toEqual({ num: 1_000_000n * 1_000_000n, den: 2_000_000n * 1_000_000n });
    expect(changePct({ num: 3n, den: 2n }, { num: 1n, den: 1n })).toEqual({ num: 100n, den: 2n });
    expect(changePct({ num: 1n, den: 1n }, { num: -2n, den: 1n })).toEqual({ num: -300n, den: 2n });
    expect(changePct({ num: 1n, den: 1n }, { num: 0n, den: 1n })).toBeNull();
  });

  it("never reads past the current frame (MN-RU-2)", () => {
    const frames: TapeFrame[] = [0, 1, 2].map((t) => ({ tick: t, solUsd: one, bars: [bar(P1, t, 1_000_000n, 1_000_000n * BigInt(t + 1))] }));
    const view = metricView(frames, 1, P1);
    expect(view("price_change_pct", 1)).toEqual(changePct(priceUsd(frames[1]?.bars[0] ?? bar(P1, 0, 1n, 1n)), priceUsd(frames[0]?.bars[0] ?? bar(P1, 0, 1n, 1n))));
    expect(view("price_change_pct", 2)).toBeNull();
    expect(metricView(frames, 3, P1)("price_usd", 1)).toBeNull();
  });
});

describe("replay engine", () => {
  // MN-RU-1: the same inputs always give byte-identical results.
  it("is deterministic", () => {
    fc.assert(
      fc.property(tapeArb, fc.array(shockArb, { maxLength: 3 }), (frames, shocks) => json(runReplay(input(frames, shocks))) === json(runReplay(input(frames, shocks)))),
      { numRuns: 100 },
    );
  });

  // MN-RU-2: cutting the tape after frame k changes nothing that happened up to frame k.
  it("never looks ahead", () => {
    fc.assert(
      fc.property(tapeArb, fc.array(shockArb, { maxLength: 3 }), fc.nat(), (frames, shocks, cut) => {
        const k = cut % frames.length;
        const full = runReplay(input(frames, shocks));
        const part = runReplay(input(frames.slice(0, k + 1), shocks));
        const lastTick = frames[k]?.tick ?? 0;
        const upTo = <T extends { tick: number }>(xs: readonly T[]) => json(xs.filter((x) => x.tick <= lastTick));
        return upTo(full.fills) === upTo(part.fills) && upTo(full.events) === upTo(part.events) && upTo(full.equity) === upTo(part.equity);
      }),
      { numRuns: 100 },
    );
  });

  // MN-ST-3 and MN-SP-5: never more open positions than the strategy allows, cash never
  // negative, and every rejected entry is recorded rather than silently dropped.
  it("respects max open positions and never overdraws", () => {
    fc.assert(
      fc.property(tapeArb, fc.array(shockArb, { maxLength: 3 }), fc.integer({ min: 1, max: 2 }), (frames, shocks, maxOpen) => {
        const s = strategy({ risk: { max_drawdown_pct: 100, max_open_positions: maxOpen, cooldown_ticks: 0 }, size: { type: "pct_equity", value: 60, max_slippage_pct: 50 } });
        const r = runReplay(input(frames, shocks, s));
        const entries = r.events.filter((e) => e.type === "entry").length;
        const answered = r.fills.filter((f) => f.side === "buy").length;
        return r.equity.every((p) => p.openPositions <= maxOpen && p.equity >= 0n) && (r.final?.cash ?? 0n) >= 0n && answered <= entries;
      }),
      { numRuns: 100 },
    );
  });

  it("exits a rugged position on its stop loss and halts on drawdown", () => {
    const frames: TapeFrame[] = Array.from({ length: 10 }, (_, t) => ({
      tick: t,
      solUsd: Ratio.parse({ num: 1n, den: 5_000n }),
      bars: [bar(P1, t, 10n ** 12n, 10n ** 12n, BigInt(1_000 + t))],
    }));
    const rug: Shock[] = [{ kind: "rug_pull", pool: P1, start: { trigger: "first_position_opened", delay: 2 } }];
    const s = strategy({ size: { type: "pct_equity", value: 50, max_slippage_pct: 5 }, risk: { max_drawdown_pct: 20, max_open_positions: 1, cooldown_ticks: 100 } });
    const r = runReplay({ ...input(frames, rug, s), settings: { ...settings, delayTicks: 0 } });
    const entry = r.events.find((e) => e.type === "entry");
    const exit = r.events.find((e) => e.type === "exit");
    expect(entry?.tick).toBe(1);
    expect(r.shockStarts).toEqual([3]);
    expect(exit).toMatchObject({ tick: 3, reason: "stop_loss" });
    expect(r.events.some((e) => e.type === "halt")).toBe(true);
    expect(r.events.filter((e) => e.type === "entry")).toHaveLength(1);
  });

  // SPEC.md "Runs": replay a 6-hour, 10-pool tape in under 10 s.
  it("replays 6 hours of 10 pools in under 10 seconds", () => {
    const ids = [
      "So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
      "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5", "ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82",
      "WENWENvqqNya429ubCdR81ZmD69brwQaaBYY6p3LCpk",
    ].map((v) => PoolId.parse(v));
    const frames: TapeFrame[] = Array.from({ length: 21_600 }, (_, t) => ({
      tick: t,
      solUsd: Ratio.parse({ num: 1n, den: 5_000n }),
      bars: ids.map((id, k) => bar(id, t, 10n ** 12n + BigInt((t * (k + 1)) % 997) * 10n ** 8n, 10n ** 12n + BigInt((t * (k + 3)) % 991) * 10n ** 8n, BigInt(1_000 + ((t * 7 + k) % 500)))),
    }));
    const s = strategy({ universe: { min_liquidity_usd: 0, max_pools: 10 }, risk: { max_drawdown_pct: 100, max_open_positions: 3, cooldown_ticks: 30 } });
    const began = performance.now();
    const r = runReplay(input(frames, presetShocks("rug_storm", frames), s));
    const took = performance.now() - began;
    expect(r.equity).toHaveLength(21_600);
    expect(r.fills.length).toBeGreaterThan(0);
    expect(took).toBeLessThan(10_000);
  });
});
