import { z } from "zod";
import type { PoolId } from "../model/units.js";
import { SEVERITIES } from "./notify.js";
import {
  EXAMPLE_STRATEGY,
  parseStrategy,
  StrategyInput,
  universeOf,
  wantsEntry,
  type Strategy,
  type StrategyIssue,
} from "./strategy.js";
import { metricView, type TapeFrame } from "./tape.js";

// Watches (docs/mvp-spec.md "Watches"): a standing question checked on every live tick, with
// the same universe rule and metric conditions as a strategy's entry. A watch is compiled by
// the strategy parser, so a condition means exactly the same thing in both places.

export const MAX_WATCHES_PER_USER = 20;

export const WatchInput = z.strictObject({
  name: z.string().min(1).max(80),
  universe: StrategyInput.shape.universe,
  conditions: StrategyInput.shape.entry,
  severity: z.enum(SEVERITIES).default("info"),
  cooldown_ticks: z.number().int().min(0).max(86_400).default(60),
  /** UTC ms; null for no expiry. */
  expires_at: z.number().int().min(0).nullable().default(null),
});
export type WatchInput = z.output<typeof WatchInput>;

export type WatchRule = Pick<Strategy, "universe" | "entry">;

export type CompileResult =
  { ok: true; rule: WatchRule } | { ok: false; issues: StrategyIssue[] };

/** Compile a watch's universe and conditions through the strategy parser. */
export function compileWatch(
  input: Pick<WatchInput, "name" | "universe" | "conditions">,
): CompileResult {
  const parsed = parseStrategy({
    ...EXAMPLE_STRATEGY,
    name: input.name,
    universe: input.universe,
    entry: input.conditions,
  });
  if (parsed.ok)
    return {
      ok: true,
      rule: {
        universe: parsed.strategy.universe,
        entry: parsed.strategy.entry,
      },
    };
  const rename = (text: string): string =>
    text.replace(/^entry\b/, "conditions");
  return {
    ok: false,
    issues: parsed.issues.map((i) => ({
      code: i.code,
      path: rename(i.path),
      message: rename(i.message),
    })),
  };
}

/** The pools in the watch's universe whose conditions hold at frames[index], seeing no later frame. */
export function watchHits(
  rule: WatchRule,
  frames: readonly TapeFrame[],
  index: number,
): PoolId[] {
  const frame = frames[index];
  if (frame === undefined) return [];
  return universeOf(rule, frame.bars)
    .filter((b) => wantsEntry(rule, metricView(frames, index, b.pool)))
    .map((b) => b.pool);
}

/** A watch that fired at `lastFiredTick` stays quiet for `cooldownTicks` ticks after it. */
export const coolingDown = (
  lastFiredTick: number | null,
  cooldownTicks: number,
  tick: number,
): boolean => lastFiredTick !== null && tick - lastFiredTick <= cooldownTicks;
