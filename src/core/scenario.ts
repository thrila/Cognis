import { z } from "zod";
import { compareFractions, fractionFromNumber } from "../model/decimal.js";
import { BPS_DENOMINATOR, PoolId, TokenAmount } from "../model/units.js";
import type { Random } from "./random.js";
import { liquidityUsd, type TapeBar, type TapeFrame } from "./tape.js";
import { formatPath } from "./strategy.js";

// Scenarios and shocks, SPEC.md "Scenarios and shocks" and docs/mvp-spec.md "Scenario
// engine". A shock changes what the shadow pools hold (`real`) or only what the strategy
// sees (`seen`), inside its pools and tick window and nowhere else (MN-SC-1).

export type Start = { readonly tick: number } | { readonly trigger: "first_position_opened"; readonly delay: number };

export type Shock =
  | { readonly kind: "liquidity_drain"; readonly pool: PoolId; readonly start: Start; readonly duration: number; readonly drainBps: number; readonly rampTicks: number }
  | { readonly kind: "price_wick"; readonly pool: PoolId; readonly start: Start; readonly duration: number; readonly moveBps: number; readonly ticksDown: number; readonly recoveryBps: number }
  | { readonly kind: "rug_pull"; readonly pool: PoolId; readonly start: Start }
  | { readonly kind: "fake_volume"; readonly pool: PoolId; readonly start: Start; readonly duration: number; readonly multiplierBps: number }
  | { readonly kind: "stale_feed"; readonly pools: readonly PoolId[]; readonly start: Start; readonly duration: number };

/** Share of the quote reserve a rug leaves behind (2%). */
export const RUG_KEEP_BPS = 200n;

/** Resolves a shock's start tick: fixed, or from the run (first position in the pool). */
export type StartOf = (shock: Shock) => number | null;

export function shockPools(s: Shock): readonly PoolId[] {
  return s.kind === "stale_feed" ? s.pools : [s.pool];
}

function window(s: Shock, startOf: StartOf, tick: number): { active: boolean; age: number; start: number } {
  const start = startOf(s);
  if (start === null || tick < start) return { active: false, age: 0, start: start ?? 0 };
  const age = tick - start + 1;
  const active = s.kind === "rug_pull" ? true : age <= s.duration;
  return { active, age, start };
}

const scale = (v: bigint, num: bigint, den: bigint): TokenAmount => {
  const r = (v * num) / den;
  const parsed = TokenAmount.safeParse(r < 1n ? 1n : r);
  return parsed.success ? parsed.data : TokenAmount.parse(1n);
};

function applyReal(bar: TapeBar, s: Shock, age: number): TapeBar {
  switch (s.kind) {
    case "liquidity_drain": {
      const k = BigInt(Math.min(age, s.rampTicks));
      const ramp = BigInt(s.rampTicks);
      const keep = BPS_DENOMINATOR * ramp - BigInt(s.drainBps) * k;
      const den = BPS_DENOMINATOR * ramp;
      return { ...bar, reserveBase: scale(bar.reserveBase, keep, den), reserveQuote: scale(bar.reserveQuote, keep, den) };
    }
    case "price_wick": {
      const move = BigInt(s.moveBps);
      let num: bigint;
      let den: bigint;
      if (age <= s.ticksDown) {
        // multiplier = 1 + move * age / ticksDown
        den = BPS_DENOMINATOR * BigInt(s.ticksDown);
        num = den + move * BigInt(age);
      } else {
        // multiplier = 1 + move * (1 - recovery * progress), progress over the rest of the window
        const rest = BigInt(Math.max(1, s.duration - s.ticksDown));
        const done = BigInt(Math.min(age - s.ticksDown, s.duration - s.ticksDown));
        den = BPS_DENOMINATOR * BPS_DENOMINATOR * rest;
        num = den + move * (BPS_DENOMINATOR * rest - BigInt(s.recoveryBps) * done);
      }
      return { ...bar, reserveQuote: scale(bar.reserveQuote, num < 1n ? 1n : num, den) };
    }
    case "rug_pull":
      return { ...bar, reserveQuote: scale(bar.reserveQuote, RUG_KEEP_BPS, BPS_DENOMINATOR) };
    case "fake_volume":
    case "stale_feed":
      return bar;
  }
}

/** The world the shadow pools follow at frame `index`. */
export function realFrame(frames: readonly TapeFrame[], index: number, shocks: readonly Shock[], startOf: StartOf): TapeFrame | null {
  const frame = frames[index];
  if (frame === undefined) return null;
  const bars = frame.bars.map((bar) => {
    let out = bar;
    for (const s of shocks) {
      if (!shockPools(s).includes(bar.pool)) continue;
      const w = window(s, startOf, frame.tick);
      if (w.active) out = applyReal(out, s, w.age);
    }
    return out;
  });
  return { ...frame, bars };
}

/** What the strategy sees at frame `index`: real, plus fake volume and frozen feeds. */
export function seenFrame(frames: readonly TapeFrame[], index: number, shocks: readonly Shock[], startOf: StartOf): TapeFrame | null {
  const real = realFrame(frames, index, shocks, startOf);
  if (real === null) return null;
  const bars = real.bars.map((bar) => {
    let out = bar;
    for (const s of shocks) {
      if (!shockPools(s).includes(bar.pool)) continue;
      const w = window(s, startOf, real.tick);
      if (!w.active) continue;
      if (s.kind === "fake_volume") {
        const m = BigInt(s.multiplierBps);
        out = {
          ...out,
          volume1hUsd: { num: out.volume1hUsd.num * m, den: out.volume1hUsd.den * BPS_DENOMINATOR },
          volume24hUsd: { num: out.volume24hUsd.num * m, den: out.volume24hUsd.den * BPS_DENOMINATOR },
        };
      }
      if (s.kind === "stale_feed") {
        // freeze at the last frame before the window; before the tape began, at the first frame
        let before = -1;
        for (let i = index - 1; i >= 0; i -= 1) {
          if ((frames[i]?.tick ?? 0) < w.start) {
            before = i;
            break;
          }
        }
        const frozen = before >= 0 ? seenFrame(frames, before, shocks, startOf) : null;
        const old = frozen?.bars.find((b) => b.pool === bar.pool);
        if (old !== undefined) out = old;
      }
    }
    return out;
  });
  return { ...real, bars };
}

// --- input schema ------------------------------------------------------------------------

const MAX_TICKS = 86_400;
const ticks = z.number().int().min(1).max(MAX_TICKS);
const StartInput = z.union([
  z.strictObject({ start_tick: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
  z.strictObject({ trigger: z.literal("first_position_opened"), delay_ticks: z.number().int().min(0).max(MAX_TICKS).default(0) }),
]);
const pool = z.string();

const ShockInput = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("liquidity_drain"), pool, when: StartInput, duration_ticks: ticks, drain_pct: z.number().min(0).max(99.99), ramp_ticks: ticks.default(1) }),
  z.strictObject({ type: z.literal("price_wick"), pool, when: StartInput, duration_ticks: ticks, move_pct: z.number().min(-99.99).max(1_000), ticks_down: ticks, recovery_pct: z.number().min(0).max(100) }),
  z.strictObject({ type: z.literal("rug_pull"), pool, when: StartInput }),
  z.strictObject({ type: z.literal("fake_volume"), pool, when: StartInput, duration_ticks: ticks, multiplier: z.number().min(1).max(1_000) }),
  z.strictObject({ type: z.literal("stale_feed"), pools: z.array(pool).min(1).max(10), when: StartInput, duration_ticks: ticks }),
]);

export const ScenarioInput = z.strictObject({
  name: z.string().min(1).max(80),
  shocks: z.array(ShockInput).max(20),
});

export interface ScenarioIssue {
  readonly path: string;
  readonly message: string;
}

export type ScenarioResult = { ok: true; name: string; shocks: Shock[] } | { ok: false; issues: ScenarioIssue[] };

export function parseScenario(input: unknown): ScenarioResult {
  const parsed = ScenarioInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => ({ path: formatPath(i.path), message: `${formatPath(i.path)}: ${i.message}` })) };
  }
  const issues: ScenarioIssue[] = [];
  const bps = (v: number, path: string): number => {
    const f = fractionFromNumber(v, 2);
    if (f === null) {
      issues.push({ path, message: `${path}: at most 2 decimal places` });
      return 0;
    }
    return Number((f.num * 100n) / f.den);
  };
  const id = (v: string, path: string): PoolId => {
    const p = PoolId.safeParse(v);
    if (p.success) return p.data;
    issues.push({ path, message: `${path}: not a Solana address` });
    return PoolId.parse("11111111111111111111111111111111");
  };
  const start = (w: z.output<typeof StartInput>): Start => ("start_tick" in w ? { tick: w.start_tick } : { trigger: w.trigger, delay: w.delay_ticks });
  const shocks = parsed.data.shocks.map((s, i): Shock => {
    const at = `shocks[${i}]`;
    switch (s.type) {
      case "liquidity_drain":
        return { kind: s.type, pool: id(s.pool, `${at}.pool`), start: start(s.when), duration: s.duration_ticks, drainBps: bps(s.drain_pct, `${at}.drain_pct`), rampTicks: s.ramp_ticks };
      case "price_wick":
        if (s.ticks_down > s.duration_ticks) issues.push({ path: `${at}.ticks_down`, message: `${at}.ticks_down: must not exceed duration_ticks` });
        return { kind: s.type, pool: id(s.pool, `${at}.pool`), start: start(s.when), duration: s.duration_ticks, moveBps: bps(s.move_pct, `${at}.move_pct`), ticksDown: s.ticks_down, recoveryBps: bps(s.recovery_pct, `${at}.recovery_pct`) };
      case "rug_pull":
        return { kind: s.type, pool: id(s.pool, `${at}.pool`), start: start(s.when) };
      case "fake_volume":
        return { kind: s.type, pool: id(s.pool, `${at}.pool`), start: start(s.when), duration: s.duration_ticks, multiplierBps: bps(s.multiplier, `${at}.multiplier`) * 100 }; // a factor, not a percent: 12.5x = 125_000 bps
      case "stale_feed":
        return { kind: s.type, pools: s.pools.map((p, j) => id(p, `${at}.pools[${j}]`)), start: start(s.when), duration: s.duration_ticks };
    }
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, name: parsed.data.name, shocks };
}

// --- presets and holdouts ----------------------------------------------------------------

/** Pools at the first frame, most liquid first. */
export function poolsByLiquidity(frames: readonly TapeFrame[]): PoolId[] {
  const bars = [...(frames[0]?.bars ?? [])];
  bars.sort((a, b) => compareFractions(liquidityUsd(b), liquidityUsd(a)));
  return bars.map((b) => b.pool);
}

export const PRESETS = ["calm", "rug_storm", "liquidity_crunch", "bad_data_day"] as const;
export type Preset = (typeof PRESETS)[number];

/** Resolve a preset against a tape: pools by liquidity rank, ticks by share of the tape. */
export function presetShocks(preset: Preset, frames: readonly TapeFrame[]): Shock[] {
  const pools = poolsByLiquidity(frames);
  const first = frames[0]?.tick ?? 0;
  const length = frames.length;
  const at = (share: number): Start => ({ tick: first + Math.floor((length * share) / 100) });
  const span = (share: number): number => Math.max(1, Math.floor((length * share) / 100));
  const p0 = pools[0];
  const p1 = pools[1] ?? p0;
  if (p0 === undefined || p1 === undefined) return [];
  switch (preset) {
    case "calm":
      return [];
    case "rug_storm":
      return [
        { kind: "fake_volume", pool: p1, start: at(30), duration: span(10), multiplierBps: 50_000 },
        { kind: "rug_pull", pool: p1, start: at(42) },
      ];
    case "liquidity_crunch":
      return [
        { kind: "liquidity_drain", pool: p0, start: at(25), duration: span(40), drainBps: 7_000, rampTicks: Math.max(1, span(5)) },
        { kind: "price_wick", pool: p0, start: at(45), duration: span(15), moveBps: -4_000, ticksDown: Math.max(1, span(2)), recoveryBps: 6_000 },
      ];
    case "bad_data_day":
      return [
        { kind: "stale_feed", pools: [p0, p1], start: at(35), duration: span(10) },
        { kind: "price_wick", pool: p0, start: at(38), duration: span(10), moveBps: -3_000, ticksDown: 1, recoveryBps: 0 },
      ];
  }
}

/** A hidden shock schedule drawn from the run's seed: 2 to 3 shocks on random pools and ticks. */
export function holdoutShocks(frames: readonly TapeFrame[], random: Random): Shock[] {
  const pools = poolsByLiquidity(frames);
  if (pools.length === 0 || frames.length < 10) return [];
  const first = frames[0]?.tick ?? 0;
  const pick = (): PoolId => pools[random.int(0, pools.length - 1)] ?? pools[0] ?? PoolId.parse("11111111111111111111111111111111");
  const tick = (): Start => ({ tick: first + random.int(Math.floor(frames.length / 10), Math.floor((frames.length * 8) / 10)) });
  const duration = (): number => random.int(Math.max(1, Math.floor(frames.length / 50)), Math.max(1, Math.floor(frames.length / 8)));
  const count = random.int(2, 3);
  const out: Shock[] = [];
  for (let i = 0; i < count; i += 1) {
    switch (random.int(0, 4)) {
      case 0:
        out.push({ kind: "liquidity_drain", pool: pick(), start: tick(), duration: duration(), drainBps: random.int(3_000, 9_000), rampTicks: random.int(1, 10) });
        break;
      case 1: {
        const d = duration();
        out.push({ kind: "price_wick", pool: pick(), start: tick(), duration: d, moveBps: -random.int(1_000, 6_000), ticksDown: random.int(1, d), recoveryBps: random.int(0, 10_000) });
        break;
      }
      case 2:
        out.push({ kind: "rug_pull", pool: pick(), start: tick() });
        break;
      case 3:
        out.push({ kind: "fake_volume", pool: pick(), start: tick(), duration: duration(), multiplierBps: random.int(20_000, 200_000) });
        break;
      default:
        out.push({ kind: "stale_feed", pools: [pick()], start: tick(), duration: duration() });
    }
  }
  return out;
}
