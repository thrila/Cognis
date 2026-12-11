import { z } from "zod";
import { compareFractions, type Fraction, fractionFromNumber } from "../model/decimal.js";
import { PoolId } from "../model/units.js";
import { liquidityUsd, type TapeBar } from "./tape.js";

// Strategies, SPEC.md "Strategies". A strategy is data: it is parsed, compiled to exact
// fractions and evaluated against metrics. Nothing in it is ever run as code (MN-ST-1).

export const METRICS = [
  "price_usd",
  "price_change_pct",
  "liquidity_usd",
  "liquidity_change_pct",
  "volume_1h_usd",
  "volume_24h_usd",
  "volume_1h_change_pct",
  "buys",
  "sells",
  "ticks_since_update",
] as const;
export type Metric = (typeof METRICS)[number];

/** Metrics measured over a window of ticks; `ticks` defaults to 60. */
export const CHANGE_METRICS: ReadonlySet<Metric> = new Set(["price_change_pct", "liquidity_change_pct", "volume_1h_change_pct"]);

/** Decimal places allowed in a condition's value, per metric. */
const METRIC_DECIMALS: Record<Metric, number> = {
  price_usd: 18,
  price_change_pct: 2,
  liquidity_usd: 6,
  liquidity_change_pct: 2,
  volume_1h_usd: 6,
  volume_24h_usd: 6,
  volume_1h_change_pct: 2,
  buys: 0,
  sells: 0,
  ticks_since_update: 0,
};

const OPS = [">", "<", ">=", "<="] as const;
export type Op = (typeof OPS)[number];

const MAX_TICKS = 86_400;
const pct = (min: number, max: number) => z.number().min(min).max(max);

const Condition = z.strictObject({
  metric: z.enum(METRICS),
  op: z.enum(OPS),
  value: z.number().min(-1e15).max(1e15),
  ticks: z.number().int().min(1).max(MAX_TICKS).optional(),
});

const ExitRule = z.union([
  Condition,
  z.strictObject({ type: z.literal("stop_loss_pct"), value: pct(0.01, 100) }),
  z.strictObject({ type: z.literal("take_profit_pct"), value: pct(0.01, 100_000) }),
  z.strictObject({ type: z.literal("max_hold_ticks"), value: z.number().int().min(1).max(MAX_TICKS) }),
]);

export const StrategyInput = z.strictObject({
  name: z.string().min(1).max(80),
  universe: z.strictObject({
    min_liquidity_usd: z.number().min(0).max(1e12).default(0),
    max_pools: z.number().int().min(1).max(10),
    pools: z.array(z.string()).max(10).optional(),
  }),
  entry: z.union([
    z.strictObject({ all: z.array(Condition).min(1).max(10) }),
    z.strictObject({ any: z.array(Condition).min(1).max(10) }),
  ]),
  size: z.strictObject({
    type: z.enum(["pct_equity", "fixed_usdc"]),
    value: z.number().gt(0).max(1e12),
    max_slippage_pct: pct(0.01, 100),
  }),
  exit: z.strictObject({ any: z.array(ExitRule).min(1).max(10) }),
  risk: z.strictObject({
    max_drawdown_pct: pct(0.01, 100),
    max_open_positions: z.number().int().min(1).max(10),
    cooldown_ticks: z.number().int().min(0).max(MAX_TICKS),
  }),
});
export type StrategyInput = z.input<typeof StrategyInput>;

export const EXAMPLE_STRATEGY = {
  name: "volume-breakout-v2",
  universe: { min_liquidity_usd: 50_000, max_pools: 3 },
  entry: {
    all: [
      { metric: "volume_1h_change_pct", op: ">", value: 100 },
      { metric: "liquidity_usd", op: ">", value: 50_000 },
    ],
  },
  size: { type: "pct_equity", value: 10, max_slippage_pct: 2 },
  exit: {
    any: [
      { type: "stop_loss_pct", value: 12 },
      { type: "take_profit_pct", value: 30 },
      { metric: "liquidity_change_pct", op: "<", value: -40 },
    ],
  },
  risk: { max_drawdown_pct: 20, max_open_positions: 2, cooldown_ticks: 8 },
} as const;

// --- compiled form -----------------------------------------------------------------------

export interface CompiledCondition {
  readonly metric: Metric;
  readonly op: Op;
  readonly value: Fraction;
  readonly ticks: number;
}

export type CompiledExit =
  | { readonly kind: "condition"; readonly condition: CompiledCondition }
  | { readonly kind: "stop_loss"; readonly pct: Fraction }
  | { readonly kind: "take_profit"; readonly pct: Fraction }
  | { readonly kind: "max_hold"; readonly ticks: number };

export interface Strategy {
  readonly name: string;
  readonly universe: { readonly minLiquidityUsd: Fraction; readonly maxPools: number; readonly pools: readonly PoolId[] | null };
  readonly entry: { readonly mode: "all" | "any"; readonly conditions: readonly CompiledCondition[] };
  readonly size: { readonly type: "pct_equity" | "fixed_usdc"; readonly value: Fraction; readonly maxSlippageBps: number };
  readonly exits: readonly CompiledExit[];
  readonly risk: { readonly maxDrawdownBps: number; readonly maxOpenPositions: number; readonly cooldownTicks: number };
}

export interface StrategyIssue {
  /** Stable code an agent can branch on. */
  readonly code: "wrong_type" | "too_big" | "too_small" | "unknown_field" | "not_allowed" | "too_precise" | "invalid";
  /** JSON path, e.g. exit.any[0].value */
  readonly path: string;
  readonly message: string;
}

export type ParseResult = { ok: true; strategy: Strategy } | { ok: false; issues: StrategyIssue[]; example: typeof EXAMPLE_STRATEGY };

export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const part of path) {
    if (typeof part === "number") out += `[${part}]`;
    else out += out === "" ? String(part) : `.${String(part)}`;
  }
  return out === "" ? "(root)" : out;
}

function issueFromZod(issue: z.core.$ZodIssue): StrategyIssue {
  const path = formatPath(issue.path);
  switch (issue.code) {
    case "invalid_type":
      return { code: "wrong_type", path, message: `${path}: expected ${issue.expected}` };
    case "too_big": {
      const got = typeof issue.input === "number" ? issue.input : null;
      const max = Number(issue.maximum);
      const hint = got !== null && max === 100 && got / 100 <= 100 && got / 100 > 0 ? `; did you mean ${got / 100}?` : "";
      return { code: "too_big", path, message: `${path}: ${String(got ?? "value")} is above the maximum ${String(issue.maximum)}${hint}` };
    }
    case "too_small":
      return { code: "too_small", path, message: `${path}: below the minimum ${String(issue.minimum)}` };
    case "unrecognized_keys":
      return { code: "unknown_field", path, message: `${path}: unknown field(s) ${issue.keys.join(", ")}` };
    case "invalid_value":
      return { code: "not_allowed", path, message: `${path}: must be one of ${issue.values.map(String).join(", ")}` };
    case "invalid_union":
      return { code: "invalid", path, message: `${path}: does not match any allowed form; see the example` };
    case "custom":
    case "invalid_element":
    case "invalid_format":
    case "invalid_key":
    case "not_multiple_of":
      return { code: "invalid", path, message: `${path}: ${issue.message}` };
  }
}

/** Parse, check and compile a strategy. Never throws, never executes anything. */
export function parseStrategy(input: unknown): ParseResult {
  const parsed = StrategyInput.safeParse(input, { reportInput: true });
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map(issueFromZod), example: EXAMPLE_STRATEGY };
  const raw = parsed.data;
  const issues: StrategyIssue[] = [];

  const exact = (value: number, decimals: number, path: string): Fraction => {
    const f = fractionFromNumber(value, decimals);
    if (f !== null) return f;
    issues.push({ code: "too_precise", path, message: `${path}: at most ${decimals} decimal places` });
    return { num: 0n, den: 1n };
  };
  const condition = (c: z.output<typeof Condition>, path: string): CompiledCondition => {
    if (c.ticks !== undefined && !CHANGE_METRICS.has(c.metric)) {
      issues.push({ code: "invalid", path: `${path}.ticks`, message: `${path}.ticks: only change metrics take ticks` });
    }
    return { metric: c.metric, op: c.op, value: exact(c.value, METRIC_DECIMALS[c.metric], `${path}.value`), ticks: c.ticks ?? 60 };
  };
  const bps = (value: number, path: string): number => {
    const f = exact(value, 2, path);
    return Number((f.num * 100n) / f.den);
  };

  const pools: PoolId[] = [];
  for (const [i, p] of (raw.universe.pools ?? []).entries()) {
    const id = PoolId.safeParse(p);
    if (id.success) pools.push(id.data);
    else issues.push({ code: "invalid", path: `universe.pools[${i}]`, message: `universe.pools[${i}]: not a Solana address` });
  }
  const entryMode = "all" in raw.entry ? "all" : "any";
  const entryList = "all" in raw.entry ? raw.entry.all : raw.entry.any;

  const strategy: Strategy = {
    name: raw.name,
    universe: {
      minLiquidityUsd: exact(raw.universe.min_liquidity_usd, 6, "universe.min_liquidity_usd"),
      maxPools: raw.universe.max_pools,
      pools: raw.universe.pools === undefined ? null : pools,
    },
    entry: { mode: entryMode, conditions: entryList.map((c, i) => condition(c, `entry.${entryMode}[${i}]`)) },
    size: {
      type: raw.size.type,
      value: exact(raw.size.value, raw.size.type === "pct_equity" ? 2 : 6, "size.value"),
      maxSlippageBps: bps(raw.size.max_slippage_pct, "size.max_slippage_pct"),
    },
    exits: raw.exit.any.map((rule, i): CompiledExit => {
      const path = `exit.any[${i}]`;
      if ("metric" in rule) return { kind: "condition", condition: condition(rule, path) };
      switch (rule.type) {
        case "stop_loss_pct":
          return { kind: "stop_loss", pct: exact(rule.value, 2, `${path}.value`) };
        case "take_profit_pct":
          return { kind: "take_profit", pct: exact(rule.value, 2, `${path}.value`) };
        case "max_hold_ticks":
          return { kind: "max_hold", ticks: rule.value };
      }
    }),
    risk: {
      maxDrawdownBps: bps(raw.risk.max_drawdown_pct, "risk.max_drawdown_pct"),
      maxOpenPositions: raw.risk.max_open_positions,
      cooldownTicks: raw.risk.cooldown_ticks,
    },
  };
  if (raw.size.type === "pct_equity" && raw.size.value > 100) {
    issues.push({ code: "too_big", path: "size.value", message: "size.value: pct_equity is at most 100" });
  }
  return issues.length > 0 ? { ok: false, issues, example: EXAMPLE_STRATEGY } : { ok: true, strategy };
}

/** JSON Schema for get_strategy_schema, generated from the schema the server enforces. */
export function strategyJsonSchema(): unknown {
  return z.toJSONSchema(StrategyInput, { io: "input" });
}

// --- evaluation --------------------------------------------------------------------------

/** What a strategy can see of one pool at one tick. null means "not known" (no history). */
export type MetricView = (metric: Metric, ticks: number) => Fraction | null;

export function holds(c: CompiledCondition, view: MetricView): boolean {
  const v = view(c.metric, c.ticks);
  if (v === null) return false;
  const cmp = compareFractions(v, c.value);
  switch (c.op) {
    case ">":
      return cmp > 0;
    case "<":
      return cmp < 0;
    case ">=":
      return cmp >= 0;
    case "<=":
      return cmp <= 0;
  }
}

/** The pools a strategy or watch looks at on one frame: its own list if it has one, above its
 * liquidity floor, most liquid first, at most max_pools. */
export function universeOf(s: Pick<Strategy, "universe">, bars: readonly TapeBar[]): TapeBar[] {
  return bars
    .filter((b) => s.universe.pools === null || s.universe.pools.includes(b.pool))
    .filter((b) => compareFractions(liquidityUsd(b), s.universe.minLiquidityUsd) >= 0)
    .sort((a, b) => compareFractions(liquidityUsd(b), liquidityUsd(a)))
    .slice(0, s.universe.maxPools);
}

export function wantsEntry(s: Pick<Strategy, "entry">, view: MetricView): boolean {
  return s.entry.mode === "all" ? s.entry.conditions.every((c) => holds(c, view)) : s.entry.conditions.some((c) => holds(c, view));
}

export interface OpenPosition {
  /** Entry price in USD per base unit. */
  readonly entryPrice: Fraction;
  readonly openedTick: number;
}

export type ExitReason = "stop_loss" | "take_profit" | "max_hold" | "condition";

/** First exit rule that fires, in the order written, or null. */
export function exitReason(s: Strategy, view: MetricView, position: OpenPosition, tick: number): ExitReason | null {
  const price = view("price_usd", 1);
  for (const rule of s.exits) {
    switch (rule.kind) {
      case "condition":
        if (holds(rule.condition, view)) return "condition";
        break;
      case "stop_loss":
        // price <= entry * (1 - pct / 100)
        if (price !== null && price.num * 100n * rule.pct.den * position.entryPrice.den <= position.entryPrice.num * (100n * rule.pct.den - rule.pct.num) * price.den) return "stop_loss";
        break;
      case "take_profit":
        // price >= entry * (1 + pct / 100)
        if (price !== null && price.num * 100n * rule.pct.den * position.entryPrice.den >= position.entryPrice.num * (100n * rule.pct.den + rule.pct.num) * price.den) return "take_profit";
        break;
      case "max_hold":
        if (tick - position.openedTick >= rule.ticks) return "max_hold";
        break;
    }
  }
  return null;
}
