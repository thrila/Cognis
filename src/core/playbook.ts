import { z } from "zod";
import { compareFractions, fractionFromNumber, type Fraction } from "../model/decimal.js";
import { PRICE_SCALE, ratio } from "../model/fixed.js";
import { BAR_MS, TIMEFRAMES, type Candle, type Timeframe } from "../model/venue.js";
import { formatPath } from "./strategy.js";

export { BAR_MS, TIMEFRAMES, type Candle, type Timeframe };

// Playbooks, SPEC.md "Execution": rules for one venue market as data. Parsed and compiled to
// exact fractions, then evaluated on closed candles only (MN-EX-4). Never run as code.

export const PLAYBOOK_METRICS = ["price", "change_pct", "rsi", "vs_sma_pct", "vs_high_pct", "vs_low_pct"] as const;
export type PlaybookMetric = (typeof PLAYBOOK_METRICS)[number];
const OPS = [">", "<", ">=", "<="] as const;
export const MAX_LOOKBACK = 200;

const Condition = z.strictObject({
  metric: z.enum(PLAYBOOK_METRICS),
  op: z.enum(OPS),
  value: z.number().min(-1e9).max(1e9),
  /** Bars the metric looks back over. Not used by `price`. */
  bars: z.number().int().min(2).max(MAX_LOOKBACK).optional(),
});
const Conditions = z.array(Condition).min(1).max(8);

export const PlaybookInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  symbol: z.string().regex(/^[A-Z0-9]{2,20}$/, "a market symbol in capitals, e.g. SOL or EURUSD"),
  timeframe: z.enum(TIMEFRAMES),
  side: z.enum(["long", "short"]),
  entry: z.union([z.strictObject({ all: Conditions }), z.strictObject({ any: Conditions })]),
  exit: z.strictObject({
    /** Required: position size is worked out from it. */
    stop_loss_pct: z.number().min(0.1).max(20),
    take_profit_pct: z.number().min(0.1).max(100).optional(),
    max_hold_bars: z.number().int().min(1).max(1_000).optional(),
    any: Conditions.optional(),
  }),
  risk: z.strictObject({
    /** Equity lost if the stop is hit, before the guardrails cap it. */
    risk_per_trade_pct: z.number().min(0.05).max(2),
    max_leverage: z.number().min(0.1).max(25),
    cooldown_bars: z.number().int().min(0).max(500).default(1),
  }),
});
export type PlaybookInput = z.input<typeof PlaybookInput>;

export const EXAMPLE_PLAYBOOK = {
  name: "SOL dip buyer",
  symbol: "SOL",
  timeframe: "1h",
  side: "long",
  entry: {
    all: [
      { metric: "rsi", op: "<", value: 35, bars: 14 },
      { metric: "vs_sma_pct", op: ">", value: -6, bars: 100 },
    ],
  },
  exit: { stop_loss_pct: 1.5, take_profit_pct: 3, max_hold_bars: 24 },
  risk: { risk_per_trade_pct: 0.5, max_leverage: 3, cooldown_bars: 2 },
} as const;

interface CompiledRule {
  readonly metric: PlaybookMetric;
  readonly op: (typeof OPS)[number];
  readonly value: Fraction;
  readonly bars: number;
}

export interface Playbook {
  readonly name: string;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly side: "long" | "short";
  readonly entry: { readonly mode: "all" | "any"; readonly rules: readonly CompiledRule[] };
  readonly stopBps: number;
  readonly takeBps: number | null;
  readonly maxHoldBars: number | null;
  readonly exitRules: readonly CompiledRule[];
  readonly riskBps: number;
  /** Leverage in hundredths: 3x is 300. */
  readonly leverageX100: number;
  readonly cooldownBars: number;
}

export interface PlaybookIssue {
  readonly path: string;
  readonly message: string;
}
export type PlaybookResult = { ok: true; playbook: Playbook } | { ok: false; issues: PlaybookIssue[]; example: typeof EXAMPLE_PLAYBOOK };

const DEFAULT_BARS = 14;

export function parsePlaybook(input: unknown): PlaybookResult {
  const parsed = PlaybookInput.safeParse(input);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map((i) => ({ path: formatPath(i.path), message: i.message })), example: EXAMPLE_PLAYBOOK };
  const raw = parsed.data;
  const issues: PlaybookIssue[] = [];
  const hundredths = (value: number, path: string): number => {
    const f = fractionFromNumber(value, 2);
    if (f !== null) return Number((f.num * 100n) / f.den);
    issues.push({ path, message: "at most 2 decimal places" });
    return 0;
  };
  const rule = (c: z.output<typeof Condition>, path: string): CompiledRule => {
    if (c.metric === "price" && c.bars !== undefined) issues.push({ path: `${path}.bars`, message: "price takes no bars" });
    const value = fractionFromNumber(c.value, c.metric === "price" ? 8 : 4);
    if (value === null) issues.push({ path: `${path}.value`, message: `at most ${c.metric === "price" ? 8 : 4} decimal places` });
    return { metric: c.metric, op: c.op, value: value ?? { num: 0n, den: 1n }, bars: c.bars ?? DEFAULT_BARS };
  };
  const mode = "all" in raw.entry ? "all" : "any";
  const rules = "all" in raw.entry ? raw.entry.all : raw.entry.any;
  const playbook: Playbook = {
    name: raw.name,
    symbol: raw.symbol,
    timeframe: raw.timeframe,
    side: raw.side,
    entry: { mode, rules: rules.map((c, i) => rule(c, `entry.${mode}[${String(i)}]`)) },
    stopBps: hundredths(raw.exit.stop_loss_pct, "exit.stop_loss_pct"),
    takeBps: raw.exit.take_profit_pct === undefined ? null : hundredths(raw.exit.take_profit_pct, "exit.take_profit_pct"),
    maxHoldBars: raw.exit.max_hold_bars ?? null,
    exitRules: (raw.exit.any ?? []).map((c, i) => rule(c, `exit.any[${String(i)}]`)),
    riskBps: hundredths(raw.risk.risk_per_trade_pct, "risk.risk_per_trade_pct"),
    leverageX100: hundredths(raw.risk.max_leverage, "risk.max_leverage"),
    cooldownBars: raw.risk.cooldown_bars,
  };
  if (raw.side === "short" && raw.exit.take_profit_pct !== undefined && raw.exit.take_profit_pct >= 100)
    issues.push({ path: "exit.take_profit_pct", message: "a short can gain less than 100%" });
  return issues.length > 0 ? { ok: false, issues, example: EXAMPLE_PLAYBOOK } : { ok: true, playbook };
}

export const playbookJsonSchema = (): unknown => z.toJSONSchema(PlaybookInput, { io: "input" });

/** The bars that had closed at `now`, oldest first. The bar still forming is dropped (MN-EX-4). */
export const closedCandles = (candles: readonly Candle[], timeframe: Timeframe, now: number): Candle[] => candles.filter((c) => c.time + BAR_MS[timeframe] <= now);

/** A metric at candles[index], from that bar and earlier ones; null without enough history. */
export function measure(metric: PlaybookMetric, bars: number, candles: readonly Candle[], index: number): Fraction | null {
  const now = candles[index];
  if (now === undefined) return null;
  const pct = (then: bigint): Fraction | null => (then <= 0n ? null : ratio((now.close - then) * 100n, then));
  switch (metric) {
    case "price":
      return ratio(now.close, PRICE_SCALE);
    case "change_pct": {
      const then = index >= bars ? candles[index - bars] : undefined;
      return then === undefined ? null : pct(then.close);
    }
    case "vs_sma_pct": {
      if (index + 1 < bars) return null;
      let sum = 0n;
      for (let i = index - bars + 1; i <= index; i += 1) sum += candles[i]?.close ?? 0n;
      return sum <= 0n ? null : ratio((now.close * BigInt(bars) - sum) * 100n, sum);
    }
    case "rsi": {
      // Cutler's RSI: plain sums of gains and losses, so it is exact and has no start-up drift.
      if (index < bars) return null;
      let gain = 0n;
      let loss = 0n;
      for (let i = index - bars + 1; i <= index; i += 1) {
        const move = (candles[i]?.close ?? 0n) - (candles[i - 1]?.close ?? 0n);
        if (move > 0n) gain += move;
        else loss -= move;
      }
      return gain + loss === 0n ? ratio(50n, 1n) : ratio(100n * gain, gain + loss);
    }
    case "vs_high_pct":
    case "vs_low_pct": {
      // The previous `bars` bars, without this one: above 0 for vs_high_pct is a breakout.
      if (index < bars) return null;
      let edge: bigint | null = null;
      for (let i = index - bars; i < index; i += 1) {
        const c = candles[i];
        if (c === undefined) return null;
        if (metric === "vs_high_pct") edge = edge === null || c.high > edge ? c.high : edge;
        else edge = edge === null || c.low < edge ? c.low : edge;
      }
      return edge === null ? null : pct(edge);
    }
  }
}

function holds(r: CompiledRule, candles: readonly Candle[], index: number): boolean {
  const v = measure(r.metric, r.bars, candles, index);
  if (v === null) return false;
  const c = compareFractions(v, r.value);
  switch (r.op) {
    case ">":
      return c > 0;
    case "<":
      return c < 0;
    case ">=":
      return c >= 0;
    case "<=":
      return c <= 0;
  }
}

export const entrySignal = (p: Playbook, candles: readonly Candle[], index: number): boolean =>
  p.entry.mode === "all" ? p.entry.rules.every((r) => holds(r, candles, index)) : p.entry.rules.some((r) => holds(r, candles, index));

export const exitSignal = (p: Playbook, candles: readonly Candle[], index: number): boolean => p.exitRules.some((r) => holds(r, candles, index));
