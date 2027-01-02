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
  saved: z.array(z.object({ id: z.string(), version: z.number(), name: z.string(), kind: z.enum(["market", "pool"]).default("pool"), about: z.string().default(""), events: z.array(z.string()).default([]), spec: z.unknown() })),
  market: z.array(z.object({ id: z.string(), name: z.string(), about: z.string(), events: z.array(z.string()), spec: z.unknown() })).default([]),
});
export type Scenarios = z.infer<typeof Scenarios>;

export const IssuedKey = z.object({ key: z.string().startsWith("cg_") }).loose();
export const Challenge = z.object({ nonce: z.string(), message: z.string(), expires_at: z.number() });

// Venue execution (SPEC.md "Execution"). Money and prices are decimal strings.
const ParamValue = z.union([z.number(), z.boolean()]);
/** One variable of a strategy file. No bounds: a switch. */
export const FileParam = z.object({ name: z.string(), label: z.string(), value: ParamValue, default: ParamValue, min: z.number().nullable(), max: z.number().nullable(), step: z.number().nullable() });
export type FileParam = z.infer<typeof FileParam>;
export const FileInfo = z.object({ about: z.string(), sides: z.array(z.enum(["long", "short"])), lookback_bars: z.number(), risk_per_trade_pct: z.number(), max_leverage: z.number(), cooldown_bars: z.number(), params: z.array(FileParam) });
export type FileInfo = z.infer<typeof FileInfo>;
/** A file for new tokens: its variables, its reasons and its money limits. */
export const TokenInfo = z.object({ about: z.string(), launchpads: z.array(z.string()), signals: z.array(z.string()), params: z.array(FileParam), money: z.object({ bankroll_sol: z.number(), per_trade_sol: z.number(), daily_loss_sol: z.number(), total_loss_sol: z.number(), max_open: z.number() }) });
export type TokenInfo = z.infer<typeof TokenInfo>;
/** What the server makes of a strategy file, or where it stopped reading. */
export const Checked = z.union([
  z.object({ valid: z.literal(true), name: z.string(), universe: z.array(z.string()), timeframe: z.string(), file: FileInfo.nullable(), token: TokenInfo.nullable().default(null) }),
  z.object({ valid: z.literal(false), issues: z.array(z.object({ path: z.string(), message: z.string(), line: z.number().optional(), column: z.number().optional() })) }),
]);
export type Checked = z.infer<typeof Checked>;
export const Language = z.object({ language: z.string(), max_universe: z.number(), examples: z.array(z.object({ id: z.string(), title: z.string(), idea: z.string(), source: z.string() })), tokens: z.object({ language: z.string(), examples: z.array(z.object({ id: z.string(), title: z.string(), idea: z.string(), source: z.string() })) }) });
export type Language = z.infer<typeof Language>;
/** Where a saved version stands. The server keeps it and moves it one way. */
export const Stage = z.enum(["test", "validating", "failed", "paper", "live"]);
export type Stage = z.infer<typeof Stage>;
export const Playbook = z.object({ stage: Stage, id: z.string(), version: z.number(), name: z.string(), symbol: z.string(), universe: z.array(z.string()), timeframe: z.string(), source: z.string(), params: z.record(z.string(), ParamValue), older: z.boolean(), file: FileInfo.nullable(), created_by: z.string(), created_at: z.number(), validated_on: z.string().nullable() });
export type Playbook = z.infer<typeof Playbook>;

export const Guardrails = z.object({
  daily_stop_bps: z.number(),
  drawdown_stop_bps: z.number(),
  risk_per_trade_bps: z.number(),
  max_leverage_x100: z.number(),
  max_trades_per_day: z.number(),
  max_losses_in_row: z.number(),
  daily_profit_cap_bps: z.number().nullable(),
});
export type Guardrails = z.infer<typeof Guardrails>;

export const Program = z.object({
  id: z.string(),
  name: z.string(),
  account_size: z.string(),
  fee: z.string(),
  daily_loss_bps: z.number(),
  max_drawdown_bps: z.number(),
  profit_target_bps: z.number(),
  min_trading_days: z.number(),
  best_day_max_bps: z.number().nullable(),
  profit_split_bps: z.number(),
  target: z.string(),
  program_daily_floor: z.string(),
  program_drawdown_floor: z.string(),
  guardrails: Guardrails,
  your_daily_floor: z.string(),
  your_drawdown_floor: z.string(),
  signup_url: z.string().nullable(),
});
export type Program = z.infer<typeof Program>;
const Referral = z.object({ url: z.string(), disclosure: z.string() }).nullable();
/** `current` false: Garuda did not answer, and these are the rules it gave at `as_of`. */
export const Programs = z.object({ as_of: z.number(), current: z.boolean(), programs: z.array(Program), referral: Referral, terms: z.array(z.string()) });
export type Programs = z.infer<typeof Programs>;

/** Where people can trade. `signup.affiliate` false: a plain link that earns Cognis nothing. */
export const Venue = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["live", "soon", "incoming"]),
  kind: z.string(),
  chain: z.string(),
  capabilities: z.array(z.string()),
  integration: z.enum(["ready", "planned"]),
  trades: z.string(),
  about: z.string(),
  key_prefix: z.string().nullable(),
  /** Real trades are not open here on this server. */
  paper_only: z.boolean(),
  signup: z.object({ url: z.url({ protocol: /^https$/ }), affiliate: z.boolean(), disclosure: z.string().nullable() }).nullable(),
});
export type Venue = z.infer<typeof Venue>;

/** A promo callout that is on right now (SPEC.md "Promo callouts"). */
export const Promo = z.object({
  id: z.string(),
  venue: z.string(),
  title: z.string(),
  body: z.string(),
  cta: z.string(),
  url: z.url({ protocol: /^https$/ }),
  disclosure: z.string().nullable(),
  starts_at: z.number(),
  ends_at: z.number(),
  active: z.boolean(),
});
export type Promo = z.infer<typeof Promo>;
export const Promos = z.array(Promo);

/** An account as its venue reported it at `read_at`. */
export const VenueAccount = z.object({
  id: z.string(),
  read_at: z.number(),
  status: z.enum(["active", "passed", "breached"]),
  daily_locked: z.boolean(),
  starting: z.string(),
  start_of_day: z.string(),
  balance: z.string(),
  equity: z.string(),
  program: z.string(),
  floors: z.object({ program_daily: z.string(), program_drawdown: z.string(), daily: z.string(), drawdown: z.string(), target: z.string() }).nullable(),
  positions: z.array(z.object({ symbol: z.string(), side: z.enum(["long", "short"]), size: z.string(), entry: z.string(), mark: z.string() })),
});
export type VenueAccount = z.infer<typeof VenueAccount>;

export const VenueMarket = z.object({ symbol: z.string(), class: z.string(), max_leverage: z.number(), tradable: z.boolean() });

const Verdict = z.enum(["passed", "breached", "target_banked", "no_trades", "not_yet"]);
const BacktestSummary = z.object({
  verdict: Verdict,
  from: z.number(),
  to: z.number(),
  bars: z.number(),
  net_pnl: z.string(),
  final_equity: z.string(),
  trades: z.number(),
  wins: z.number(),
  trading_days: z.number(),
  worst_drawdown_bps: z.number(),
  worst_day_bps: z.number(),
  best_day_share_bps: z.number(),
  guardrail_pauses: z.number(),
  room_left: z.object({ daily_bps: z.number(), drawdown_bps: z.number() }),
});
export type BacktestSummary = z.infer<typeof BacktestSummary>;
/** What it takes to run a backtest again. Kept whole, unknown parts too: its fingerprint is of all of it. */
export const BacktestRecord = z.looseObject({
  format: z.string(),
  fingerprint: z.string(),
  bars: z.array(z.looseObject({ symbol: z.string(), from: z.number(), to: z.number(), sha256: z.string() })),
  result: z.looseObject({ net_pnl: z.string(), trades: z.array(z.looseObject({ symbol: z.string(), side: z.string(), opened_at: z.number(), closed_at: z.number(), entry: z.string(), exit: z.string(), size: z.string(), pnl: z.string(), reason: z.string() })) }),
});
export type BacktestRecord = z.infer<typeof BacktestRecord>;
const Told = z.object({ net_pnl: z.string(), trades: z.number() });
export const RecordCheck = z.object({ same: z.boolean(), record_whole: z.boolean(), engine_same: z.boolean(), bars: z.array(z.object({ symbol: z.string(), same: z.boolean(), bars: z.number() })), result_same: z.boolean(), then: Told, now: Told, why: z.string() });
export type RecordCheck = z.infer<typeof RecordCheck>;

export const Backtest = z.object({
  not_tested: z.string().optional(),
  playbook: z.string().nullable(),
  fingerprint: z.string().optional(),
  record: BacktestRecord.optional(),
  universe: z.array(z.string()),
  timeframe: z.string(),
  markets: z.array(z.object({ symbol: z.string(), from: z.number(), bars: z.number(), trades: z.number(), wins: z.number(), pnl: z.string() })),
  program: Program,
  policy: Guardrails,
  data: z.object({ from: z.number(), to: z.number(), bars: z.number(), missing: z.number() }),
  regimes: z.array(z.object({ regime: z.enum(["rising", "falling", "sideways"]), trades: z.number(), wins: z.number(), pnl: z.string() })),
  result: BacktestSummary.extend({
    curve: z.array(z.object({ at: z.number(), equity: z.string() })),
    recent_trades: z.array(z.object({ symbol: z.string(), side: z.string(), opened_at: z.number(), closed_at: z.number(), entry: z.string(), exit: z.string(), size: z.string(), pnl: z.string(), reason: z.string(), because: z.array(z.string()).default([]) })),
  }),
});
export type Backtest = z.infer<typeof Backtest>;

/** One kept backtest, as a list shows it. */
export const KeptTest = z.object({ id: z.string(), playbook: z.string(), program: z.string(), at: z.number(), times: z.number(), replayable: z.boolean(), net_pnl: z.string(), trades: z.number(), wins: z.number(), verdict: BacktestSummary.shape.verdict });
export type KeptTest = z.infer<typeof KeptTest>;
export const History = z.object({ versions: z.array(z.object({ version: z.number(), stage: Stage, created_at: z.number(), tests: z.array(KeptTest) })) });
export type History = z.infer<typeof History>;
export const OpenedTest = Backtest.extend({ test: KeptTest });
export const Replayed = z.object({ replay: RecordCheck });

/** Many backtests of one playbook, best evidence first. `curve` is equity in bps of the start. */
export const Sweep = z.object({
  name: z.string(),
  program: z.object({ id: z.string(), name: z.string() }),
  tests_run: z.number(),
  luck_bar: z.number(),
  beats_luck: z.boolean(),
  note: z.string(),
  markets: z.array(z.object({ symbol: z.string(), timeframe: z.string(), from: z.number(), to: z.number(), bars: z.number(), missing: z.number() })),
  skipped: z.array(z.object({ symbol: z.string(), timeframe: z.string(), why: z.string() })),
  /** The variables whose values the tests differ by: x, then y if there are two. */
  axes: z.array(z.object({ name: z.string(), label: z.string() })),
  /** A part of a map: every value the whole map has, and how many parts that is. */
  map: z.object({ xs: z.array(z.number()), ys: z.array(z.number()), parts: z.number() }).optional(),
  tests: z.array(
    z.object({
      symbol: z.string(),
      timeframe: z.string(),
      x: z.number(),
      y: z.number().nullable(),
      own: z.boolean(),
      verdict: Verdict,
      net_pnl: z.string(),
      trades: z.number(),
      wins: z.number(),
      worst_drawdown_bps: z.number(),
      t: z.number().nullable(),
      curve: z.array(z.number()),
    }),
  ),
});
export type Sweep = z.infer<typeof Sweep>;
/** Nine or fewer tests of an optimisation; `parts` says how many calls make the whole. */
export const OptimisePart = z.object({
  part: z.number(),
  parts: z.number(),
  tests_planned: z.number(),
  left_out: z.number(),
  left_out_why: z.string().nullable(),
  axes: z.array(z.object({ name: z.string(), label: z.string(), values: z.array(z.number()) })),
  data: z.object({ from: z.number(), to: z.number(), bars: z.number() }),
  tests: z.array(z.object({ n: z.number(), values: z.array(z.number()), own: z.boolean(), net_pnl: z.string(), trades: z.number(), wins: z.number(), worst_drawdown_bps: z.number(), t: z.number().nullable(), thirds: z.array(z.number().nullable()), noise: z.array(z.enum(["few_trades", "one_trade", "one_stretch"])), curve: z.array(z.number()) })),
});
export type OptimisePart = z.infer<typeof OptimisePart>;
export const Match = z.object({ playbook: z.string().nullable(), suggested: z.string().nullable(), why: z.string(), tiers: z.array(z.object({ program: Program, result: BacktestSummary })), referral: Referral });
export type Match = z.infer<typeof Match>;

const Edge = z.object({ trades: z.number(), wins: z.number(), expectancy_r: z.number(), sharpe_per_trade: z.number() });
const Sizing = z.object({ basis: z.enum(["none", "unproven", "measured"]), full_kelly_bps: z.number(), confidence_bps: z.number(), risk_per_trade_bps: z.number() });
export const Validation = z.object({
  proof: z.string(),
  playbook: z.string(),
  program: z.string(),
  policy: Guardrails,
  at: z.number(),
  times_sealed_piece_played: z.number(),
  result: z.object({
    passed: z.boolean(),
    reasons: z.array(z.string()),
    rounds: z.array(z.object({ train_from: z.number(), test_from: z.number(), test_to: z.number(), sizing: Sizing, test: Edge, return_bps: z.number(), breached: z.boolean(), curve: z.array(z.object({ at: z.number(), bps: z.number() })) })),
    test: Edge,
    sizing: Sizing,
    sealed_from: z.number(),
    to: z.number(),
    sealed: Edge.extend({ return_bps: z.number(), breached: z.boolean() }).nullable(),
  }),
});
export type Validation = z.infer<typeof Validation>;
export const Readiness = z.object({
  playbook: z.string(),
  stage: Stage,
  program: z.string(),
  validation: Validation.nullable(),
  paper: z
    .object({
      needs_ms: z.number(),
      passed: z.boolean(),
      runs: z.array(z.object({ deployment: z.string(), status: z.string(), ran_ms: z.number(), closed_trades: z.number(), net_pnl: z.string(), fees: z.string(), passed: z.boolean(), waiting_for: z.array(z.string()) })),
    })
    .nullable(),
  tradable: z.boolean(),
});
export type Readiness = z.infer<typeof Readiness>;

export const Connections = z.object({
  ready: z.boolean(),
  connections: z.array(z.object({ id: z.string(), label: z.string(), mode: z.enum(["sandbox", "live"]), tier: z.string(), key_hint: z.string().nullable(), created_at: z.number() })),
  signup: z.object({ required: z.boolean(), url: z.string().nullable(), disclosure: z.string().nullable(), stated_at: z.number().nullable() }),
});
export type Connections = z.infer<typeof Connections>;

export const Deployment = z.object({
  id: z.string(),
  mode: z.enum(["paper", "sandbox", "live"]),
  status: z.enum(["active", "stopping", "stopped", "passed", "breached"]),
  status_reason: z.string().nullable(),
  playbook: z.string(),
  name: z.string(),
  symbol: z.string(),
  universe: z.array(z.string()),
  timeframe: z.string().nullable(),
  own: z.boolean(),
  program: z.string(),
  policy: Guardrails,
  created_at: z.number(),
  ended_at: z.number().nullable(),
  starting: z.string(),
  equity: z.string(),
  balance: z.string(),
  start_of_day: z.string(),
  floors: z.object({ program_daily: z.string(), program_drawdown: z.string(), daily: z.string(), drawdown: z.string(), target: z.string() }),
  last: z.object({ at: z.number(), price: z.string(), why: z.string() }).nullable(),
  position: z.object({ symbol: z.string(), side: z.string(), size: z.string(), entry: z.string(), stop: z.string(), take: z.string().nullable() }).nullable(),
  trades_today: z.number(),
  trading_days: z.number(),
  min_trading_days: z.number(),
});
export type Deployment = z.infer<typeof Deployment>;
const RiskPart = z.object({ bps: z.number(), usd: z.string() });
/** What a trade risks, and what the record of its trades supports. */
export const TradeSizing = z.object({ now: RiskPart, supports: RiskPart.nullable(), full_kelly: RiskPart.nullable(), limit: RiskPart, use: RiskPart, say: z.string().nullable(), test_trades: z.number(), run_trades: z.number(), note: z.string() });
export type TradeSizing = z.infer<typeof TradeSizing>;
const Way = z.enum(["long", "short"]);
const NetView = z.object({
  long_usd: z.string(),
  short_usd: z.string(),
  net_usd: z.string(),
  btc_usd: z.string().nullable(),
  items: z.array(z.object({ deployment: z.string(), name: z.string(), mode: z.string(), symbol: z.string(), side: Way, value_usd: z.string() })),
});
export type NetView = z.infer<typeof NetView>;
export const HedgeView = z.object({
  hedge: z.string(),
  status: z.enum(["open", "closed"]),
  symbol: z.string(),
  side: Way,
  size: z.string(),
  value_usd: z.string(),
  entry: z.string(),
  pnl_usd: z.string(),
  funding_paid_usd: z.string(),
  close_cost_usd: z.string().nullable(),
  loss_limit_usd: z.string(),
  covered_closed: z.boolean(),
});
export type HedgeView = z.infer<typeof HedgeView>;
const HedgeOffer = z.object({
  ok: z.literal(true),
  market: z.string(),
  side: Way,
  size: z.string(),
  price: z.string(),
  value_usd: z.string(),
  net_after_usd: z.string(),
  held_by: z.enum(["leverage", "btc"]).nullable(),
  fees_usd: z.string(),
  slippage_usd: z.string(),
  funding_day_usd: z.string(),
  loss_limit_usd: z.string(),
});
export type HedgeOffer = z.infer<typeof HedgeOffer>;
export const Exposure = z.object({ paper: NetView, venue: NetView.nullable(), hedge: HedgeView.nullable(), offer: z.union([HedgeOffer, z.object({ ok: z.literal(false), why: z.string() })]).nullable(), choices: z.array(z.string()), note: z.string() });
export type Exposure = z.infer<typeof Exposure>;
export const SignalCheck = z.object({
  name: z.string(),
  /** Null when the file ended before it got to it. */
  on: z.boolean().nullable(),
  any: z.boolean(),
  parts: z.array(z.object({ left: z.string().nullable(), op: z.string(), right: z.string().nullable(), a: z.number().nullable(), b: z.number().nullable(), yes: z.boolean() })),
});
export type SignalCheck = z.infer<typeof SignalCheck>;
/** One market's signals at its last closed bar. */
export const Waiting = z.object({ symbol: z.string(), bar: z.number(), signals: z.array(SignalCheck) });
export type Waiting = z.infer<typeof Waiting>;
export const DeploymentDetail = Deployment.extend({
  waiting: z.array(Waiting).default([]),
  sizing: TradeSizing,
  orders: z.array(z.object({ id: z.string(), kind: z.string(), side: z.string(), size: z.string(), status: z.string(), price: z.string().nullable(), pnl: z.string().nullable(), reason: z.string(), note: z.string().nullable(), created_at: z.number() })),
  events: z.array(z.object({ at: z.number(), kind: z.string(), text: z.string() })),
  points: z.array(z.object({ at: z.number(), equity: z.string(), start_of_day: z.string() })),
});
export type DeploymentDetail = z.infer<typeof DeploymentDetail>;
export const Started = z.object({ deployment: z.string() });

const PerBar = z.array(z.number().nullable());
/** The day's levels, one value a bar, as each stood when that bar closed (SPEC.md "Day levels"). */
export const DayLevels = z.object({
  vwap: PerBar,
  sigma: PerBar,
  before: z.object({ poc: PerBar, high: PerBar, low: PerBar }),
  days: z.array(z.object({ from: z.number(), to: z.number(), done: z.boolean(), poc: z.number(), high: z.number(), low: z.number(), row: z.number().optional(), rows: z.array(z.tuple([z.number(), z.number()])).optional() })),
});
export type DayLevels = z.infer<typeof DayLevels>;
const SetupTally = z.object({ times: z.number(), won: z.number(), lost: z.number(), not_ended: z.number(), added_up_pct: z.number() });
/** Circled bars, read: the levels near them, and the rule once a level is picked. */
export const SetupRead = z.object({
  symbol: z.string(),
  timeframe: z.string(),
  marks: z.array(z.object({ time: z.number(), side: z.enum(["long", "short"]), unclear: z.string().optional() })),
  levels: z.array(z.object({ level: z.string(), name: z.string(), marks: z.number(), distance: z.number(), unit: z.string() })),
  exits: z.object({ room: z.number(), reward: z.number(), hold: z.number(), unit: z.string() }).optional(),
  level: z.string().optional(),
  rule: z.string().optional(),
  draft: z.object({ source: z.string() }).optional(),
  every_time: SetupTally.extend({ from: z.number(), to: z.number(), outside_marked_days: SetupTally, rows: z.array(z.tuple([z.number(), z.number(), z.number().nullable(), z.number().nullable()])) }).optional(),
  seen_days: z.array(z.string()).optional(),
});
export type SetupRead = z.infer<typeof SetupRead>;
/** Bars as [time, open, high, low, close], oldest first. */
export const Chart = z.object({ levels: DayLevels.optional(), symbol: z.string(), timeframe: z.string(), candles: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])) });
export type Chart = z.infer<typeof Chart>;
export const Stored = z.object({ bars: z.number(), series: z.array(z.object({ symbol: z.string(), timeframe: z.string(), bars: z.number(), first: z.number(), last: z.number() })) });
export type Stored = z.infer<typeof Stored>;

// The leaderboard: results and names, never rules.
export const Board = z.object({
  ranked_by: z.string(),
  entries: z.array(
    z.object({
      rank: z.number(),
      id: z.string(),
      title: z.string(),
      author: z.string(),
      about: z.string(),
      symbol: z.string(),
      universe: z.array(z.string()),
      timeframe: z.string(),
      program: z.string(),
      listed_at: z.number(),
      price_usdc: z.string().nullable(),
      score: z.number(),
      test: Edge,
      sealed: z.object({ trades: z.number(), expectancy_r: z.number(), return_bps: z.number() }),
      times_sealed_piece_played: z.number(),
      paper: z.object({ closed_trades: z.number(), net_pnl: z.string() }),
      curve: z.array(z.object({ at: z.number(), bps: z.number() })),
    }),
  ),
});
export type Board = z.infer<typeof Board>;
const AccessStatus = z.enum(["asked", "paying", "granted", "refused"]);
export const Mine = z.object({
  can_sell: z.boolean(),
  listed: z.array(z.object({ id: z.string(), title: z.string(), playbook: z.string() })),
  access: z.array(z.object({ listing: z.string(), status: AccessStatus })),
  requests: z.array(z.object({ listing: z.string(), title: z.string(), user: z.string(), note: z.string(), at: z.number() })),
});
export type Mine = z.infer<typeof Mine>;
export const Access = z.object({ listing: z.string(), status: AccessStatus, pay: z.object({ usdc: z.string(), pay_to: z.string(), link: z.string().startsWith("solana:") }).nullable() });
export type Access = z.infer<typeof Access>;

export const Basket = z.object({
  program: z.object({ id: z.string(), name: z.string() }),
  max_loss_pct: z.number(),
  multiplier: z.number(),
  floor_bps: z.number(),
  from: z.number(),
  to: z.number(),
  return_bps: z.number(),
  plain_return_bps: z.number(),
  worst_fall_bps: z.number(),
  plain_worst_fall_bps: z.number(),
  held_floor: z.boolean(),
  legs: z.array(z.object({ playbook: z.string(), name: z.string(), symbol: z.string(), weight_pct: z.number(), return_bps: z.number(), trades: z.number() })),
  curve: z.array(z.object({ at: z.number(), value_bps: z.number(), plain_bps: z.number(), invested_pct: z.number() })),
  note: z.string(),
});
export type Basket = z.infer<typeof Basket>;
export const BasketStarted = z.object({ started: z.array(z.unknown()), refused: z.array(z.object({ playbook: z.string(), why: z.string() })) });
export type BasketStarted = z.infer<typeof BasketStarted>;

// Token hunts on pump.fun. Amounts are SOL as text; statistics about tokens are the feed's own.
export const HuntSpec = z.object({
  name: z.string(),
  filters: z.object({
    stage: z.enum(["any", "curve", "graduated"]),
    launchpads: z.array(z.string()).default(["pump.fun"]),
    min_age_min: z.number(),
    max_age_min: z.number(),
    min_liquidity_usd: z.number(),
    min_mcap_usd: z.number(),
    max_mcap_usd: z.number(),
    min_holders: z.number(),
    min_traders_1h: z.number(),
    min_volume_1h_usd: z.number(),
    max_dev_pct: z.number(),
    max_top_holders_pct: z.number(),
    safe_rights: z.boolean(),
  }),
  entry: z.object({ min_change_5m_pct: z.number(), max_change_5m_pct: z.number(), min_buy_share_pct: z.number() }),
  exit: z.object({ stop_loss_pct: z.number(), take_profit_pct: z.number(), trailing_pct: z.number().nullable(), max_hold_min: z.number() }),
  guardrails: z.object({
    bankroll_sol: z.number(),
    per_trade_sol: z.number(),
    max_open: z.number(),
    max_trades_per_day: z.number(),
    max_losses_in_row: z.number(),
    daily_loss_sol: z.number(),
    total_loss_sol: z.number(),
    max_round_trip_pct: z.number(),
  }),
  /** Copies this wallet, on paper only. */
  follow: z.object({ wallet: z.string(), max_delay_s: z.number(), max_gap_pct: z.number() }).optional(),
});
export type HuntSpec = z.infer<typeof HuntSpec>;
export const HuntPreview = z.object({
  at: z.number(),
  looked_at: z.number(),
  matched: z.number(),
  turned_away: z.array(z.object({ filter: z.string(), tokens: z.number() })),
  /** How many tokens each of the file's signals is true for. */
  signals: z.array(z.object({ name: z.string(), tokens: z.number() })).default([]),
  tokens: z.array(z.object({ mint: z.string(), symbol: z.string(), launchpad: z.string().default("pump.fun"), icon: z.string().nullable(), age_min: z.number(), stage: z.string(), mcap_usd: z.number(), liquidity_usd: z.number(), holders: z.number(), volume_1h_usd: z.number(), change_5m_pct: z.number(), because: z.array(z.string()).default([]) })),
});
export type HuntPreview = z.infer<typeof HuntPreview>;
export const Hunt = z.object({
  id: z.string(),
  name: z.string(),
  mode: z.enum(["paper", "live"]),
  status: z.enum(["active", "stopping", "stopped"]),
  reason: z.string().nullable(),
  hunt: HuntSpec,
  file: z.object({ source: z.string(), params: z.record(z.string(), ParamValue), older: z.boolean(), about: z.string() }),
  wallet: z.string().nullable(),
  created_at: z.number(),
  ended_at: z.number().nullable(),
  last_at: z.number().nullable(),
  why: z.string().nullable(),
  matched: z.number(),
  looked_at: z.number(),
  start_sol: z.string(),
  equity_sol: z.string(),
  pnl_sol: z.string(),
  loss_line_sol: z.string(),
  day_line_sol: z.string(),
  trades_today: z.number(),
  closed: z.number(),
  wins: z.number(),
  held: z.array(z.object({ mint: z.string(), symbol: z.string(), cost_sol: z.string(), change_pct: z.number().nullable(), opened_at: z.number(), priced: z.boolean(), because: z.array(z.string()).default([]) })),
  asks: z.array(z.object({ id: z.string(), kind: z.enum(["buy", "sell"]), mint: z.string(), symbol: z.string(), amount_sol: z.string().nullable(), exit: z.string().nullable(), at: z.number(), expires_at: z.number().nullable() })),
  trial: z.object({ ran_ms: z.number(), needs_ms: z.number(), trades: z.number(), needs_trades: z.number(), needs: z.array(z.string()), passed: z.boolean() }).nullable(),
  live_open: z.boolean(),
});
export type Hunt = z.infer<typeof Hunt>;
export const HuntDetail = Hunt.extend({
  trades: z.array(z.object({ mint: z.string(), symbol: z.string(), cost_sol: z.string(), pnl_sol: z.string(), opened_at: z.number(), closed_at: z.number(), exit: z.string() })),
  points: z.array(z.object({ at: z.number(), equity_sol: z.string() })),
});
export type HuntDetail = z.infer<typeof HuntDetail>;
export const HuntStarted = z.object({ hunt: z.string() });
export const BuiltSwap = z.object({ transaction: z.string(), wallet: z.string(), receives: z.string().nullable() });
export const Booked = z.object({ booked: z.boolean(), waiting: z.boolean() });

// Assets to browse, and the person's own list. Figures are the feeds' own.
const AssetHead = z.object({ kind: z.enum(["perp", "token"]), ref: z.string(), symbol: z.string(), name: z.string(), logo: z.string().nullable() });
const Num = z.number().nullable().optional();
export const FoundAsset = AssetHead.extend({ class: z.string(), mine: z.boolean(), in_strategies: z.boolean(), verified: z.boolean(), max_leverage: z.number().optional(), open: z.boolean().optional(), price_usd: Num, market_cap_usd: Num, liquidity_usd: Num, change_24h_pct: Num });
export type FoundAsset = z.infer<typeof FoundAsset>;
export const FoundAssets = z.object({ total: z.number(), classes: z.array(z.string()).optional(), assets: z.array(FoundAsset) });
export const MyAssets = z.object({ assets: z.array(AssetHead.extend({ added_at: z.number() })) });

// A strategy file on real bars, up to where the sealed part begins.
const BarRow = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]);
export const Inspection = z.object({
  symbol: z.string(),
  timeframe: z.string(),
  candles: z.array(BarRow),
  plots: z.array(z.object({ label: z.string(), values: z.array(z.number().nullable()) })),
  signals: z.array(z.object({ name: z.string(), times: z.array(z.number()) })),
  asks: z.array(z.object({ time: z.number(), side: z.enum(["long", "short"]), because: z.array(z.string()) })),
  sealed_from: z.number(),
});
export type Inspection = z.infer<typeof Inspection>;

// Strategy logs and what-if scenarios (SPEC.md "Strategy logs", "Market scenarios").
export const LogStep = z.object({ kind: z.enum(["signal", "decision", "order", "fill", "track", "limit", "note"]), name: z.string(), text: z.string(), symbol: z.string().nullable(), bar: z.number().nullable(), thread: z.string().nullable(), signals: z.array(z.string()), values: z.record(z.string(), z.number()), at: z.number(), id: z.number().optional(), by: z.string().optional() });
export type LogStep = z.infer<typeof LogStep>;
export const SignalTally = z.object({ name: z.string(), seen: z.number(), trades: z.number(), wins: z.number(), pnl: z.number() });
export type SignalTally = z.infer<typeof SignalTally>;
export const StrategyLog = z.object({ run: z.string(), steps: z.array(LogStep), signals: z.array(SignalTally), more: z.number().nullable() });
export type StrategyLog = z.infer<typeof StrategyLog>;

const Candle = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]);
export const ScenarioRun = z.object({
  scenario: z.object({ id: z.string().nullable(), name: z.string(), about: z.string() }),
  playbook: z.string().nullable(),
  name: z.string(),
  timeframe: z.string(),
  program: z.string(),
  held_up: z.boolean(),
  why: z.string(),
  calm: z.object({ net_pnl: z.string(), trades: z.number(), worst_drawdown_bps: z.number() }),
  result: z.object({ net_pnl: z.string(), trades: z.number(), worst_drawdown_bps: z.number(), recent_trades: Backtest.shape.result.shape.recent_trades }),
  equity: z.array(z.object({ at: z.number(), equity: z.string(), calm: z.string() })),
  events: z.array(z.object({ type: z.string(), text: z.string(), at: z.number().nullable(), until: z.number().nullable(), in_trade: z.string().nullable(), cost_usd: z.string().nullable() })),
  chart: z.object({ symbol: z.string(), candles: z.array(Candle), calm: z.array(z.number()) }),
  steps: z.array(LogStep),
  signals: z.array(SignalTally),
});
export type ScenarioRun = z.infer<typeof ScenarioRun>;
export const Comparison = z.object({
  scenarios: z.array(z.object({ id: z.string().nullable(), name: z.string(), about: z.string() })),
  rows: z.array(z.object({ playbook: z.string().nullable(), name: z.string(), cells: z.array(z.object({ scenario: z.string(), held_up: z.boolean(), why: z.string(), net_pnl: z.string(), calm_pnl: z.string(), trades: z.number(), worst_drawdown_bps: z.number() })) })),
});
export type Comparison = z.infer<typeof Comparison>;
export const OrderBook = z.object({ symbol: z.string(), at: z.number(), mid: z.number(), spread_bps: z.number(), near: z.array(z.object({ within_pct: z.number(), bid_usd: z.number(), ask_usd: z.number(), imbalance: z.number().nullable() })), open_interest_usd: z.number(), funding_8h_pct: z.number(), volume_24h_usd: z.number() });
export type OrderBook = z.infer<typeof OrderBook>;
export const TapePrices = z.object({ pool: z.string(), tape: z.string(), tick_seconds: z.number(), points: z.array(z.tuple([z.number(), z.number(), z.number()])) });
export type TapePrices = z.infer<typeof TapePrices>;

// Profile and portfolio (SPEC.md "Profiles and portfolio"). Money stays as decimal strings in
// its own currency; USD and SOL are never added together.
export const RiskPosture = z.enum(["conservative", "balanced", "aggressive"]);
export type RiskPosture = z.infer<typeof RiskPosture>;
export const Visibility = z.enum(["private", "public"]);
export type Visibility = z.infer<typeof Visibility>;
export const Profile = z.object({
  display_name: z.string(),
  handle: z.string().nullable(),
  bio: z.string(),
  visibility: Visibility,
  picture_at: z.number().nullable(),
  timezone: z.string(),
  risk_posture: RiskPosture,
  default_program: z.string(),
  updated_at: z.number().nullable(),
});
export type Profile = z.infer<typeof Profile>;
export type ProfilePatch = Partial<Pick<Profile, "display_name" | "bio" | "timezone" | "risk_posture" | "default_program"> & { handle: string }>;
const UsdBucket = z.object({ count: z.number(), running: z.number(), starting_usd: z.string(), equity_usd: z.string(), pnl_usd: z.string() });
const SolBucket = z.object({ count: z.number(), running: z.number(), starting_sol: z.string(), equity_sol: z.string(), pnl_sol: z.string() });
export const Portfolio = z.object({
  at: z.number(),
  deployments: z.object({
    count: z.number(),
    running: z.number(),
    by_mode: z.object({ paper: UsdBucket, sandbox: UsdBucket, live: UsdBucket }),
    by_status: z.object({ active: z.number(), stopping: z.number(), stopped: z.number(), passed: z.number(), breached: z.number() }),
    items: z.array(z.object({ id: z.string(), name: z.string(), mode: z.string(), status: z.string(), symbol: z.string(), starting_usd: z.string(), equity_usd: z.string(), pnl_usd: z.string() })),
  }),
  hunts: z.object({
    count: z.number(),
    running: z.number(),
    by_mode: z.object({ paper: SolBucket, live: SolBucket }),
    by_status: z.object({ active: z.number(), stopping: z.number(), stopped: z.number() }),
    items: z.array(z.object({ id: z.string(), name: z.string(), mode: z.string(), status: z.string(), starting_sol: z.string(), equity_sol: z.string(), pnl_sol: z.string() })),
  }),
  watchlist: z.object({ total: z.number(), perps: z.number(), tokens: z.number() }),
  connections: z.object({ total: z.number(), sandbox: z.number(), live: z.number() }),
  note: z.string(),
});
export type Portfolio = z.infer<typeof Portfolio>;

/** P&L over time as [when, amount] pairs, one line a mode. */
const Curve = z.array(z.tuple([z.number(), z.string()]));
export type Curve = z.infer<typeof Curve>;
export const Curves = z.object({ usd: z.object({ paper: Curve, sandbox: Curve, live: Curve }), sol: z.object({ paper: Curve, live: Curve }) });
export type Curves = z.infer<typeof Curves>;

const PublicBook = z.object({
  count: z.number(),
  running: z.number(),
  starting: z.string(),
  pnl: z.string(),
  runs: z.array(z.object({ name: z.string(), market: z.string(), status: z.string(), started_at: z.number(), pnl: z.string(), starting: z.string() })),
  curve: Curve,
});
export type PublicBook = z.infer<typeof PublicBook>;
/** Someone's public page: only what they chose to show, and paper runs only. */
export const PublicProfile = z.object({ handle: z.string(), display_name: z.string(), bio: z.string(), picture_at: z.number().nullable(), since: z.string(), usd: PublicBook, sol: PublicBook, note: z.string() });
export type PublicProfile = z.infer<typeof PublicProfile>;

// Agents over a whole strategy, market pattern alerts, the inbox and push (SPEC.md).
export const PhaseState = z.enum(["done", "now", "failed", "waiting", "yours"]);
export type PhaseState = z.infer<typeof PhaseState>;
export const Variable = z.object({ name: z.string(), label: z.string(), value: ParamValue, min: z.number().optional(), max: z.number().optional(), step: z.number().optional(), changed: z.boolean().optional() });
export type Variable = z.infer<typeof Variable>;
export const Phases = z.object({
  playbook: z.string(),
  name: z.string(),
  universe: z.array(z.string()),
  timeframe: z.string(),
  program: z.string(),
  phases: z.array(z.object({ name: z.string(), state: PhaseState, says: z.string() })),
  variables: z.array(Variable),
  runs: z.array(z.object({ id: z.string(), mode: z.string(), status: z.string(), program: z.string(), starting: z.string(), equity: z.string(), created_at: z.number(), ended_at: z.number().nullable() })),
  next: z.string(),
});
export type Phases = z.infer<typeof Phases>;
export const VariablesSet = z.object({ saved: z.object({ playbook: z.string() }).nullable(), from: z.string().optional(), variables: z.array(Variable), note: z.string() });
export type VariablesSet = z.infer<typeof VariablesSet>;
export const StartedRun = z.object({ deployment: z.string(), mode: z.string(), playbook: z.string(), program: z.string(), again_from: z.string().optional() });
export type StartedRun = z.infer<typeof StartedRun>;
export const StoppedRun = z.object({ deployment: z.string(), status: z.string(), note: z.string() });
export type StoppedRun = z.infer<typeof StoppedRun>;

export const Severity = z.enum(["info", "notable", "urgent"]);
export type Severity = z.infer<typeof Severity>;
export const Sure = z.object({ times: z.number(), worked: z.number(), usual: z.number(), share: z.number().nullable(), low: z.number().nullable(), high: z.number().nullable(), verdict: z.enum(["too_few", "usual", "better", "worse"]), move: z.number().nullable() });
export type Sure = z.infer<typeof Sure>;
export const PatternLook = z.object({ symbol: z.string(), timeframe: z.string(), words: z.string(), now: z.boolean(), recent: z.array(z.number()), sure: Sure, sure_words: z.string(), after_bars: z.number(), note: z.string() });
export type PatternLook = z.infer<typeof PatternLook>;
export const MarketAlert = z.object({ id: z.string(), name: z.string(), symbol: z.string(), timeframe: z.string(), words: z.string(), severity: Severity, cooldown_bars: z.number(), sure: Sure, sure_words: z.string(), fired: z.number(), last_fired: z.object({ bar: z.number(), at: z.number() }).nullable(), created_at: z.number() });
export type MarketAlert = z.infer<typeof MarketAlert>;
/** What a notification points at. */
const InboxLinks = z.object({ run: z.string().optional(), market: z.string().optional(), strategy: z.string().optional() }).nullable().catch(null);
export const InboxItem = z.object({ id: z.string(), source: z.string(), agent: z.string().nullable(), severity: Severity, title: z.string(), body: z.string(), links: InboxLinks, count: z.number(), created_at: z.number(), read: z.boolean(), label: z.string().nullable() });
export type InboxItem = z.infer<typeof InboxItem>;
export const NotifyChannel = z.object({ kind: z.enum(["telegram", "webhook", "push"]), target: z.string(), min_severity: Severity });
export type NotifyChannel = z.infer<typeof NotifyChannel>;
export const PushState = z.object({ key: z.string().nullable(), devices: z.array(z.object({ id: z.string(), label: z.string(), created_at: z.number() })) });
export type PushState = z.infer<typeof PushState>;
export const SeenAgent = z.object({ name: z.string(), version: z.string().nullable(), first_seen_at: z.number(), last_seen_at: z.number() });
export type SeenAgent = z.infer<typeof SeenAgent>;
export const TelegramCode = z.object({ code: z.string(), expires_at: z.number(), send: z.string() });
export type TelegramCode = z.infer<typeof TelegramCode>;

const Steps = z.object({ signed_up: z.number(), agent: z.number(), tested: z.number(), validated: z.number(), paper: z.number(), week2: z.number(), week2_of: z.number(), week2_early: z.number() });
export type Steps = z.infer<typeof Steps>;
export const Growth = z.object({
  from: z.number(),
  to: z.number(),
  funnel: Steps,
  sources: z.array(Steps.extend({ source: z.string(), visits: z.number() })),
  weeks: z.array(Steps.extend({ week: z.number() })),
  days: z.array(z.object({ day: z.number(), visits: z.number() })),
});
export type Growth = z.infer<typeof Growth>;
