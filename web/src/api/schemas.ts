import { z } from "zod";

// What /api/v1 returns, parsed before any screen reads it: a reply that does not match is an
// error the screen shows, never a half-drawn page. Field names are the API's (snake_case).

export const ApiError = z.object({
  code: z.string(),
  message: z.string(),
  fix: z.string().optional(),
  path: z.string().optional(),
});
export type ApiError = z.infer<typeof ApiError>;

export const Quota = z.object({ runs_left_today: z.number(), concurrent_free: z.number() });
export type Quota = z.infer<typeof Quota>;

/** Every reply: ok with data, or not ok with an error. The data is parsed by the caller's schema. */
export const Envelope = z.object({ ok: z.boolean(), data: z.unknown().optional(), error: z.unknown().optional(), quota: Quota.optional() });

/** An exact amount: micro-USDC as a string, and the server's own text for it. */
export const Money = z.object({ micro: z.string().regex(/^-?[0-9]+$/), text: z.string() });
export type Money = z.infer<typeof Money>;

export const ShockKind = z.enum(["liquidity_drain", "price_wick", "rug_pull", "fake_volume", "stale_feed"]);
export type ShockKind = z.infer<typeof ShockKind>;

export const Check = z.object({ name: z.string(), passed: z.boolean(), evidence_ticks: z.array(z.number()) });
export type Check = z.infer<typeof Check>;

export const ShockReaction = z.object({
  kind: ShockKind,
  start_tick: z.number().nullable(),
  exposed: z.boolean(),
  ticks_to_close: z.number().nullable(),
  loss: Money,
});
export type ShockReaction = z.infer<typeof ShockReaction>;

// A report's fills hold the orders that filled and the ones the market refused (src/core/shadow.ts):
// a rejection has a reason and no amount.
export const Fill = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fill"), tick: z.number(), pool: z.string(), side: z.enum(["buy", "sell"]), usdc: z.string() }),
  z.object({ kind: z.literal("rejection"), tick: z.number(), pool: z.string(), side: z.enum(["buy", "sell"]), reason: z.string() }),
]);
export type Fill = z.infer<typeof Fill>;

export const EquityPoint = z.object({ tick: z.number(), equity_usdc: z.number(), open_positions: z.number() });

export const TradeRow = z.object({ pool: z.string(), open_tick: z.number(), close_tick: z.number(), pnl: Money });

export const Report = z.object({
  detail: z.enum(["summary", "standard", "full"]),
  net_pnl: Money,
  net_pnl_pct: z.string(),
  final_equity: Money,
  max_drawdown_pct: z.string(),
  stress_score: z.number(),
  stress_formula: z.string(),
  time_in_market_pct: z.string(),
  trades: z.number(),
  win_rate_pct: z.string(),
  checks: z.array(Check),
  shocks: z.array(ShockReaction),
  fees: z.object({ network: Money, pool: Money, slippage: Money }).optional(),
  equity_curve: z.array(EquityPoint).optional(),
  fills: z.array(Fill).optional(),
  trade_list: z.array(TradeRow).optional(),
});
export type Report = z.infer<typeof Report>;

export const Run = z.object({
  id: z.string(),
  status: z.enum(["running", "done", "failed", "archived"]),
  strategy: z.string(),
  scenario: z.string(),
  tape: z.string(),
  seed: z.string().nullable(),
  created_at: z.number(),
  finished_at: z.number().nullable(),
  report_hash: z.string().nullable(),
  devnet_tx: z.string().nullable(),
  devnet_url: z.string().nullable(),
  error: z.string().nullable(),
  report: Report.nullable(),
  warnings: z.array(z.string()),
  /** A forward test's window; through_tick is how far its report reaches while it runs. */
  live: z.object({ from_tick: z.number(), to_tick: z.number().nullable(), through_tick: z.number().nullable() }).nullable().default(null),
});
export type Run = z.infer<typeof Run>;

export const Timeline = z.object({
  run: z.string(),
  first_tick: z.number(),
  last_tick: z.number(),
  step: z.number(),
  pools: z.array(z.object({ pool: z.string(), points: z.array(z.object({ tick: z.number(), price_usd: z.string() })) })),
  shocks: z.array(z.object({ shock: z.number(), kind: ShockKind, pools: z.array(z.string()), start_tick: z.number().nullable(), end_tick: z.number().nullable() })),
});
export type Timeline = z.infer<typeof Timeline>;

export const Tape = z.object({
  id: z.string(),
  name: z.string(),
  pools: z.array(z.string()),
  started_at: z.number(),
  ended_at: z.number().nullable(),
  last_tick: z.number().nullable(),
  status: z.enum(["recording", "done"]),
  tick_seconds: z.number(),
});
export type Tape = z.infer<typeof Tape>;

export const Pool = z.object({
  pool: z.string(),
  tape: z.string(),
  tick: z.number(),
  price_usd: z.string(),
  liquidity_usd: z.string(),
  volume_1h_usd: z.string(),
  volume_24h_usd: z.string(),
  buys: z.number(),
  sells: z.number(),
  fee_bps: z.number(),
  stale_ticks: z.number(),
  /** Null when the tape stored no name for the pool (MN-TR-8). */
  base_symbol: z.string().nullable(),
  quote_symbol: z.string().nullable(),
  dex: z.string().nullable(),
});
export type Pool = z.infer<typeof Pool>;

const Condition = z.object({ metric: z.string(), op: z.string(), value: z.number(), ticks: z.number().optional() });
const ExitRule = z.union([Condition, z.object({ type: z.string(), value: z.number() })]);

/** A strategy as its agent wrote it (create_strategy's input), for showing back. */
export const StrategySpec = z.object({
  name: z.string(),
  universe: z.object({ min_liquidity_usd: z.number().optional(), max_pools: z.number(), pools: z.array(z.string()).optional() }),
  entry: z.union([z.object({ all: z.array(Condition) }), z.object({ any: z.array(Condition) })]),
  size: z.object({ type: z.string(), value: z.number(), max_slippage_pct: z.number() }),
  exit: z.object({ any: z.array(ExitRule) }),
  risk: z.object({ max_drawdown_pct: z.number(), max_open_positions: z.number(), cooldown_ticks: z.number() }),
});

export const StrategyDetail = z.object({ id: z.string(), version: z.number(), name: z.string(), createdBy: z.string().optional(), spec: StrategySpec });
export type StrategyDetail = z.infer<typeof StrategyDetail>;

export const StrategySummary = z.object({ id: z.string(), version: z.number(), name: z.string() }).loose();
export type StrategySummary = z.infer<typeof StrategySummary>;

export const Scenarios = z.object({
  presets: z.array(z.string()),
  holdout: z.string(),
  saved: z.array(z.object({ id: z.string(), version: z.number(), name: z.string() }).loose()),
});
export type Scenarios = z.infer<typeof Scenarios>;

export const IssuedKey = z.object({ key: z.string().startsWith("cg_") }).loose();
export const Challenge = z.object({ nonce: z.string(), message: z.string(), expires_at: z.number() });
