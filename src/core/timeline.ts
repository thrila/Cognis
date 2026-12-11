import type { Fraction } from "../model/decimal.js";
import type { PoolId } from "../model/units.js";
import type { RunInput, RunResult } from "./engine.js";
import { realFrame, shockPools, type Shock } from "./scenario.js";
import { priceUsd } from "./tape.js";

// A run's timeline for the run view: each pool's price at each tick as the shadow world saw it
// (shocks applied), and each shock's window. Pure, from the same input and replay that the
// report uses, so the chart and the report never disagree.

export interface PricePoint {
  readonly tick: number;
  /** USD per whole base token, 8 decimals, rounded down. Text, so no float reaches the API. */
  readonly priceUsd: string;
}

export interface ShockWindow {
  readonly shock: number;
  readonly kind: Shock["kind"];
  readonly pools: readonly PoolId[];
  /** Null when the shock never started (its trigger never fired). */
  readonly startTick: number | null;
  readonly endTick: number | null;
}

export interface Timeline {
  readonly firstTick: number;
  readonly lastTick: number;
  /** Every `step`-th frame, plus the last; a shock's start and end frames are always kept. */
  readonly step: number;
  readonly pools: readonly { readonly pool: PoolId; readonly points: readonly PricePoint[] }[];
  readonly shocks: readonly ShockWindow[];
}

export const MAX_TIMELINE_POINTS = 2_000;

const PRICE_DECIMALS = 8n;

/** A non-negative fraction as a decimal string with 8 places, rounded down. */
export function fixed8(f: Fraction): string {
  if (f.den <= 0n || f.num < 0n) return "0.00000000";
  const scaled = (f.num * 10n ** PRICE_DECIMALS) / f.den;
  const s = scaled.toString().padStart(Number(PRICE_DECIMALS) + 1, "0");
  return `${s.slice(0, s.length - Number(PRICE_DECIMALS))}.${s.slice(s.length - Number(PRICE_DECIMALS))}`;
}

export function timeline(input: RunInput, run: RunResult, maxPoints = MAX_TIMELINE_POINTS): Timeline {
  const frames = input.frames;
  const firstTick = frames[0]?.tick ?? 0;
  const lastTick = frames[frames.length - 1]?.tick ?? 0;
  const startOf = (s: Shock): number | null => run.shockStarts[input.shocks.indexOf(s)] ?? null;

  const shocks: ShockWindow[] = input.shocks.map((s, k) => {
    const start = run.shockStarts[k] ?? null;
    // The same window the report uses for a shock's reaction: a rug never ends.
    const end = start === null ? null : s.kind === "rug_pull" ? lastTick : Math.min(lastTick, start + s.duration - 1);
    return { shock: k, kind: s.kind, pools: shockPools(s), startTick: start, endTick: end };
  });

  const step = Math.max(1, Math.ceil(frames.length / Math.max(1, maxPoints)));
  const edges = new Set<number>();
  for (const w of shocks) {
    if (w.startTick !== null) edges.add(w.startTick);
    if (w.endTick !== null) edges.add(w.endTick);
  }
  const byPool = new Map<PoolId, PricePoint[]>();
  for (let i = 0; i < frames.length; i += 1) {
    const tick = frames[i]?.tick ?? 0;
    if (i % step !== 0 && i !== frames.length - 1 && !edges.has(tick)) continue;
    const frame = realFrame(frames, i, input.shocks, startOf);
    if (frame === null) continue;
    for (const bar of frame.bars) {
      const points = byPool.get(bar.pool) ?? [];
      points.push({ tick, priceUsd: fixed8(priceUsd(bar)) });
      byPool.set(bar.pool, points);
    }
  }
  return { firstTick, lastTick, step, pools: [...byPool.entries()].map(([pool, points]) => ({ pool, points })), shocks };
}
