import { TOKEN_VENUE, venueOf, type Param } from "../core/script/script.js";
import { parseTokenFile } from "../core/token-file.js";
import { z } from "zod";
import { headroomBps, measured, othersOf, runBacktest, type BacktestResult, type Market } from "../core/backtest.js";
import { MIN_PERIOD_BARS, within, type Period } from "../core/period.js";
import { BacktestRecord, csvOf, ENGINE, FORMAT, rangeOf, RecordBody, resultOf } from "../core/record.js";
import { canonicalJson } from "../core/report.js";
import { sha256Hex } from "../platform/hash.js";
import { decodeState, encodeState, newState, type ExecState } from "../core/exec-state.js";
import type { DeploymentFigure } from "../core/portfolio.js";
import { defaultPolicy, feeOn, floorsOf, PolicyInput, policyIssues, tighter, type Policy } from "../core/guardrails.js";
import { openPaper } from "../core/paper.js";
import { closedCandles, EXAMPLE_PLAYBOOK, FileInput, isFile, MAX_LOOKBACK, parseFile, parsePlaybook, playbookJsonSchema, readsOf, tapeFor, untested, usesOf, type Playbook, type PlaybookIssue } from "../core/playbook.js";
import { EXAMPLES, LANGUAGE, TOKEN_EXAMPLES, TOKEN_LANGUAGE } from "../core/library.js";
import { MAX_UNIVERSE } from "../core/script/script.js";
import { MAX_NEED } from "../core/script/values.js";
import { sourceOf } from "../core/translate.js";
import { dayView, hasDays, leadFor, type DayView } from "../core/day-view.js";
import { beforeSeal, MIN_SEALED_TRADES, MIN_TEST_TRADES, prove, type Proof, type ProofFailure } from "../core/proof.js";
import type { Random } from "../core/random.js";
import { edgeOf, MIN_SIZED_TRADES, rMultiples, runScores, sizeByEdge, sizeTogether, type Edge, type FilledOrder, type Sizing } from "../core/sizing.js";
import { appError, fail, ok, type AppError, type Result } from "../model/errors.js";
import { bpsOf, notional, price, size, text, usd } from "../model/fixed.js";
import { idSchema, newId, versionedRef } from "../model/ids.js";
import { BAR_MS, TIMEFRAMES, ProgramJson, programJson, type Candle, type Market as Listed, type ProgramRules, type Timeframe, type VenueAccount } from "../model/venue.js";
import { GARUDA, isPaperOnly, PHOENIX, VENUES, type VenueInfo } from "../model/venues.js";
import type { Clock } from "../platform/clock.js";
import { VenueError, type Venue, type VenueKey } from "../platform/garuda.js";
import type { Vault } from "../platform/vault.js";
import type { VenueAdapterRegistry } from "../platform/venue-adapters.js";
import type { ConnectionRow, DeploymentRow, ExecutionRepository, Mode, NewDeployment, OrderRow, PlaybookRow, ProofRow, Stage } from "../repository/execution.js";
import type { NotifyService } from "./notify.js";
import { VolumePending, type MarketStore } from "./market-store.js";
import { basket, deepestFall } from "../core/product.js";
import { axisOf, byRegime, coverage, luckBar, MAP_PARTS, mapOf, mapPart, pairsNear, pairsPart, REGIMES, type Axis, MAX_TESTS, MIN_RANKED_TRADES, tOf, variants } from "../core/sweep.js";

/** One market's bars, and from when its volume is known when bars before that were left out. */
export interface Priced extends Market {
  readonly volumeFrom?: number;
}
/** What a playbook reads: asked for whole, so nothing can load its bars and forget the rest. */
interface Needs {
  readonly universe: readonly string[];
  readonly timeframe: Timeframe;
  readonly beside: readonly string[];
  readonly volume: boolean;
}
const needsOf = (p: Playbook): Needs => ({ universe: p.universe, timeframe: p.timeframe, beside: readsOf(p), volume: usesOf(p).volume });
const noVolume = (symbol: string, timeframe: Timeframe, from: number): AppError =>
  appError("conflict", `the ${timeframe} bars of ${symbol} before ${new Date(from).toISOString().slice(0, 16).replace("T", " ")} UTC have no volume, and this file reads volume`, { path: "period", fix: "test from that date on, use a shorter timeframe, or leave volume out" });

// Playbooks, program matching, venue connections and deployments (SPEC.md "Execution"): what a
// person or agent asks for. The worker that trades is ./executor.ts.

export { PolicyInput };

export const MAX_RUNNING = 5;
const MAX_CONNECTIONS = 6;
/** Typed by the person to start a live deployment (MN-EX-7). */
export const LIVE_CONFIRMATION = "TRADE LIVE";
export const AFFILIATE_NOTE = "Cognis earns a commission when you buy a challenge through this link. The price you pay is the same.";
/** The share of the program's daily and total limits that must be left for a tier to be suggested. */
const COMFORT_BPS = 2_500;

const DAY_MS = 86_400_000;
/** How far back each timeframe is tested: about as much as Garuda serves in one reply. */
const WINDOW_DAYS: Record<Timeframe, number> = { "5m": 3, "15m": 10, "1h": 90, "4h": 180 };

export { price, text, usd };

/** One spelling of a policy, so equal guardrails compare equal. */
const policyJson = (p: Policy): string => JSON.stringify(PolicyInput.parse({ ...p }));

export const programOf = (d: Pick<DeploymentRow, "programJson">): ProgramRules => ProgramJson.parse(JSON.parse(d.programJson));
export const policyOf = (d: Pick<DeploymentRow, "policyJson">): Policy => PolicyInput.parse(JSON.parse(d.policyJson));
/** The guardrails a step trades by: the run's own, with the size it was set to when that is smaller (MN-KS-1). */
export const sizedPolicy = (d: DeploymentRow): Policy => {
  const p = policyOf(d);
  return d.riskBps === null ? p : { ...p, risk_per_trade_bps: Math.min(p.risk_per_trade_bps, d.riskBps) };
};
/** Starting and last seen equity: the one place the deployment view and the portfolio read them. */
function figuresOf(d: DeploymentRow, state: ExecState): { rules: ProgramRules; starting: bigint; equity: bigint } {
  const rules = programOf(d);
  const starting = state.seen?.starting ?? state.paper?.starting ?? rules.accountSize;
  return { rules, starting, equity: state.seen?.equity ?? starting };
}
/** Where in a file an issue is, for the fix line. */
const whereIn = (i: PlaybookIssue | undefined): string | undefined => (i?.line === undefined ? undefined : `line ${String(i.line)}, column ${String(i.column ?? 1)} of the file`);
export function playbookOf(row: PlaybookRow): Playbook {
  const r = parsePlaybook(JSON.parse(row.specJson));
  if (!r.ok) throw new Error(`saved playbook ${row.id}@${String(row.version)} no longer parses`);
  return r.playbook;
}

/**
 * Garuda's public data, shared by every request in an isolate. Prices are kept 10 seconds or
 * longer: the more markets in use, the longer, so the total stays under its 30 a minute.
 */
export interface MarketData {
  rules(): Promise<ProgramRules[]>;
  markets(): Promise<Listed[]>;
  /** The latest bars, enough for a playbook that reads `lookback`. The last may still be forming. */
  live(symbol: string, timeframe: Timeframe, lookback?: number): Promise<Candle[]>;
  /** The backtest's window. */
  window(symbol: string, timeframe: Timeframe): Promise<Candle[]>;
}

/**
 * Keeps the last good answer per key for a while. Only finished answers are kept: a Worker may
 * not wait on a request that another request started. `join` shares unfinished ones too, for
 * the executor, whose steps all run inside one Durable Object.
 */
class Kept<T> {
  private readonly slots = new Map<string, { at: number; value: T }>();
  private readonly asking = new Map<string, Promise<T>>();
  constructor(
    private readonly clock: Clock,
    private readonly join: boolean,
  ) {}
  get size(): number {
    return this.slots.size;
  }
  async get(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const now = this.clock.now();
    const hit = this.slots.get(key);
    if (hit !== undefined && now - hit.at < ttl) return hit.value;
    const shared = this.join ? this.asking.get(key) : undefined;
    if (shared !== undefined) return shared;
    for (const [k, s] of this.slots) if (now - s.at > 600_000) this.slots.delete(k);
    const asked = load();
    this.asking.set(key, asked);
    try {
      const value = await asked;
      this.slots.set(key, { at: now, value });
      return value;
    } finally {
      this.asking.delete(key);
    }
  }
}

/**
 * What the venue last said about each connected account, for a few seconds: a page, a refresh and
 * an agent asking together cost one request. Keyed by connection, whose owner is checked first.
 */
export interface AccountReads {
  get(connectionId: string, load: () => Promise<VenueAccount>): Promise<{ account: VenueAccount; at: number }>;
}
export const READ_MS = 15_000;
export function newAccountReads(clock: Clock): AccountReads {
  const kept = new Kept<{ account: VenueAccount; at: number }>(clock, false);
  return { get: (id, load) => kept.get(id, READ_MS, async () => ({ account: await load(), at: clock.now() })) };
}

/** The live window for a file that looks back further than MAX_LOOKBACK. Two windows, so runs share prices. */
const LONG_LOOKBACK = MAX_NEED + 1;

/** Asks again once: Garuda's slow minutes are often one lost request. Reads only; never an order. */
const twice = <T>(ask: () => Promise<T>): Promise<T> => ask().catch(ask);

export function newMarketData(venue: Venue, clock: Clock, join = false): MarketData {
  const rules = new Kept<ProgramRules[]>(clock, join);
  const markets = new Kept<Listed[]>(clock, join);
  const live = new Kept<Candle[]>(clock, join);
  const windows = new Kept<Candle[]>(clock, join);
  return {
    rules: () => rules.get("", 600_000, () => twice(() => venue.rules())),
    markets: () => markets.get("", 60_000, () => twice(() => venue.markets())),
    live: (symbol, tf, lookback = 0) => {
      const bars = lookback <= MAX_LOOKBACK + 2 ? MAX_LOOKBACK : LONG_LOOKBACK;
      return live.get(`${symbol} ${tf} ${String(bars)}`, Math.max(10_000, live.size * 2_500), () => {
        const now = clock.now();
        // Twice the look-back, so a weekend's gap still leaves enough bars.
        return venue.candles(symbol, tf, now - BAR_MS[tf] * bars * 2, now);
      });
    },
    window: (symbol, tf) =>
      windows.get(`${symbol} ${tf}`, 300_000, () => {
        const now = clock.now();
        return twice(() => venue.candles(symbol, tf, now - WINDOW_DAYS[tf] * DAY_MS, now));
      }),
  };
}

const PolicyArg = PolicyInput.optional();
const DraftOrRef = {
  playbook: versionedRef("play").optional(),
  draft: z.unknown().optional(),
  /** For a strategy file: values for its variables, and the markets to use, for this test only. */
  params: FileInput.shape.params,
  universe: FileInput.shape.universe,
};
const Moment = z.number().int().min(0).max(8_640_000_000_000_000);
/** Which bars to trade on, inside what is not sealed (MN-PE-1). */
export const PeriodInput = z
  .strictObject({ from: Moment.optional(), to: Moment.optional(), bars: z.number().int().min(MIN_PERIOD_BARS).max(3_000).optional() })
  .refine((p) => p.bars === undefined || p.from === undefined, { path: ["bars"], message: "give a start or a number of bars, not both" })
  .refine((p) => p.from === undefined || p.to === undefined || p.from < p.to, { path: ["to"], message: "it must end after it starts" })
  .optional();
export const BacktestPlaybookInput = z.strictObject({ ...DraftOrRef, program: z.string().min(1).max(40).default("squire"), policy: PolicyArg, period: PeriodInput, record: z.boolean().optional() });
export const MatchInput = z.strictObject({ ...DraftOrRef, period: PeriodInput });
export const ProveInput = z.strictObject({ playbook: versionedRef("play"), program: z.string().min(1).max(40).default("squire"), policy: PolicyArg });
/** The program is only asked for before a validation: after one, the version has its own. */
export const ReadinessInput = z.strictObject({ playbook: versionedRef("play"), program: z.string().min(1).max(40).optional() });
export const StartDeploymentInput = z.strictObject({
  playbook: versionedRef("play"),
  mode: z.enum(["paper", "sandbox"]).default("paper"),
  /** Paper only, and only the one it passed on: the version already has its program. */
  program: z.string().min(1).max(40).optional(),
  connection: idSchema("conn").optional(),
  policy: PolicyArg,
});
/** What a list of tests shows of each. */
export const TestSummary = z.object({ net_pnl: z.string(), trades: z.number(), wins: z.number(), verdict: z.string(), worst_drawdown_bps: z.number(), from: z.number(), to: z.number() });
type TestSummary = z.output<typeof TestSummary>;
const StartedReply = z.looseObject({ deployment: z.string() });
const Symbol = z.string().regex(/^[A-Z0-9]{1,16}$/, "a market symbol, such as SOL");
export const CandlesInput = z.strictObject({ symbol: Symbol, timeframe: z.enum(TIMEFRAMES).default("1h"), bars: z.number().int().min(10).max(1_000).default(300), to: z.number().int().min(0).optional(), levels: z.boolean().default(false) });
export const InspectInput = z.strictObject({ ...DraftOrRef, symbol: Symbol.optional(), bars: z.number().int().min(20).max(500).default(200) });
export const SweepInput = z.strictObject({
  ...DraftOrRef,
  /** Left out: the playbook's own market and bar length. */
  symbols: z.array(Symbol).min(1).max(4).optional(),
  timeframes: z.array(z.enum(TIMEFRAMES)).min(1).max(2).optional(),
  /** One or two of a file's variables to try values of. Left out: its first two numbers. */
  over: z.array(z.string().max(60)).min(1).max(2).optional(),
  /** One part of the 144-test map of one market, instead of the nine pairs. */
  map_part: z.number().int().min(0).max(MAP_PARTS - 1).optional(),
  period: PeriodInput,
  program: z.string().min(1).max(40).default("squire"),
  policy: PolicyArg,
});
export const TightenInput = z.strictObject({ deployment: idSchema("dep"), policy: PolicyInput.partial() });
export const ResizeInput = z.strictObject({ deployment: idSchema("dep"), risk_bps: z.number().int().min(1).max(200) });
/** What a finished validation keeps of its test trades. */
const KeptTests = z.object({ test: z.object({ trades: z.number().int().min(0), wins: z.number().int().min(0), expectancy_r: z.number(), sharpe_per_trade: z.number() }) });
const NO_TESTS: Edge = { trades: 0, wins: 0, expectancy: 0, sharpe: 0 };
/** Read at once to score a run: far more than its trade limits allow in months. */
const SCORED_ORDERS = 1_000;
const ProductLeg = z.strictObject({ playbook: versionedRef("play"), weight_pct: z.number().int().min(5).max(100) });
export const ProductInput = z
  .strictObject({
    legs: z.array(ProductLeg).min(1).max(5),
    /** The most the basket is meant to lose, percent of its start. */
    max_loss_pct: z.number().min(1).max(6).default(4),
    /** How hard it leans on the room above the floor. */
    multiplier: z.number().int().min(1).max(20).default(10),
    program: z.string().min(1).max(40).default("squire"),
  })
  .refine((p) => p.legs.reduce((sum, l) => sum + l.weight_pct, 0) === 100, { path: ["legs"], message: "the weights must add up to 100" })
  .refine((p) => new Set(p.legs.map((l) => l.playbook.id)).size === p.legs.length, { path: ["legs"], message: "use each playbook once" });
export const StartLiveInput = z.strictObject({ playbook: versionedRef("play"), connection: idSchema("conn"), policy: PolicyArg, confirm: z.string().max(40) });
export const ConnectionInput = z.strictObject({
  label: z.string().trim().min(1).max(60),
  key: z.string().trim().regex(/^gks_[A-Za-z0-9_-]{8,200}$/, "a Garuda API key starts with gks_"),
  /** Needed with a personal key: the evaluation to trade. */
  account: z.string().trim().min(1).max(200).optional(),
});

type Draft = { playbook?: { id: string; version: number | null } | undefined; draft?: unknown; params?: FileInput["params"]; universe?: string[] | undefined };
/** What to test: read, with the saved row it came from and the file it is, if it is one. */
interface Picked {
  playbook: Playbook;
  row: PlaybookRow | null;
  file: FileInput | null;
  /** What was sent or saved, with the values and markets passed for this test. */
  input: unknown;
}
export const parsedFile = (saved: unknown): FileInput | null => {
  const r = FileInput.safeParse(saved);
  return r.success ? r.data : null;
};
/** What a strategy file says about itself, for a person or an agent to read. */
const paramView = (v: Param) => ({ name: v.name, label: v.label, value: v.value, default: v.initial, min: v.range?.min ?? null, max: v.range?.max ?? null, step: v.range?.step ?? null });
const fileView = (p: Playbook) =>
  p.kind === "rules"
    ? null
    : {
        about: p.script.about,
        sides: p.script.sides,
        lookback_bars: p.script.need,
        risk_per_trade_pct: p.script.riskPct,
        max_leverage: p.script.leverage,
        cooldown_bars: p.script.cooldown,
        params: p.script.params.map(paramView),
      };
const headView = (p: Playbook) => ({ name: p.name, universe: p.universe, timeframe: p.timeframe, file: fileView(p) });

/** Why a version takes no more tests, or none may start on it (SPEC.md "Locked phases"). */
const NEW_VERSION = "save a changed copy with create_playbook or set_variables: it is a new version and starts at test. list_backtests shows the tests this one had";
const LOCKED: Readonly<Record<Exclude<Stage, "test">, string>> = {
  validating: "is being validated",
  failed: "has been validated and did not pass",
  paper: "has passed validation",
  live: "is trading live",
};
const lockedError = (ref: string, stage: Exclude<Stage, "test">): AppError => appError("conflict", `${ref} ${LOCKED[stage]}, so its tests are closed`, { path: "playbook", fix: NEW_VERSION });
const notPassed = (r: PlaybookRow): AppError | null => {
  const ref = `${r.id}@${String(r.version)}`;
  switch (r.stage) {
    case "paper":
    case "live":
      return null;
    case "test":
      return appError("conflict", `${ref} has not been validated`, { path: "playbook", fix: "run_validation first: only a version that passed can run" });
    case "validating":
      return appError("conflict", `${ref} is being validated`, { path: "playbook", fix: "wait for it, or run_validation again if it was cut off" });
    case "failed":
      return appError("conflict", `${ref} did not pass validation`, { path: "playbook", fix: "change it and validate the new version, or run_validation again later" });
  }
};
/** What a file asks for: its text with the values and markets it really uses, so the same strategy is the same key. */
const sameAs = (input: unknown): string => {
  const file = parsedFile(input);
  if (file === null) return canonicalJson(input);
  const read = parsePlaybook(file);
  return canonicalJson(read.ok && read.playbook.kind === "script" ? [file.source, read.playbook.script.params.map((p) => [p.name, p.value]), read.playbook.universe] : [file]);
};
/** Longer than this a record is not kept beside its result: the database takes rows of up to 2 MB. */
const MAX_KEPT = 900_000;

export interface Bench {
  readonly playbook: Playbook;
  /** The saved version, or null for a draft. */
  readonly ref: string | null;
  readonly rules: ProgramRules;
  readonly policy: Policy;
  /** Bars before the seal, up to the end of the period. */
  readonly markets: readonly Priced[];
  /** Trades start here; earlier bars only feed the indicators. */
  readonly from: number;
  readonly file: FileInput | null;
  readonly input: unknown;
}

export interface ExecutionDeps {
  repo: ExecutionRepository;
  venue: Venue;
  data: MarketData;
  /** Kept copies and stored candles: what is shown and tested. Starting anything uses `data`. */
  store: MarketStore;
  /** Null when no VENUE_KEY_SECRET is set: paper still works, connections do not. */
  vault: Vault | null;
  /** Shared by an isolate's requests. */
  reads: AccountReads;
  clock: Clock;
  random: () => Random;
  notify: Pick<NotifyService, "system">;
  /** Cognis's own Garuda referral code. Null: no referral link and no sign-up step. */
  refCode: string | null;
  /** Pump.fun trades from people's own wallets are open on this server. */
  pumpLive?: boolean;
  /** Wakes the executor; a lost wake is picked up by the minute cron. */
  wake: () => void;
  /** The registered venue adapters; without it the catalogue itself is listed. */
  venueAdapters?: VenueAdapterRegistry;
}

export const notFound = (what: string, fix: string): AppError => appError("not_found", `no such ${what}`, { fix });
const unreachable = (e: unknown): AppError => {
  if (!(e instanceof VenueError)) console.error(`garuda: ${e instanceof Error ? `${e.name}: ${e.message}` : "failed"}`);
  return appError("internal", e instanceof VenueError ? `Garuda: ${e.message}` : "Garuda could not be reached", { fix: "try again in a minute" });
};

export const sealedFor = (userId: string, connectionId: string): string => `${userId}:${connectionId}`;

export const programView = (r: ProgramRules, refUrl: string | null) => {
  const p = defaultPolicy(r);
  const f = floorsOf({ starting: r.accountSize, startOfDay: r.accountSize }, r, p);
  return {
    id: r.id,
    name: r.name,
    account_size: usd(r.accountSize),
    fee: usd(r.fee),
    daily_loss_bps: r.dailyLossBps,
    max_drawdown_bps: r.maxDrawdownBps,
    profit_target_bps: r.profitTargetBps,
    min_trading_days: r.minTradingDays,
    best_day_max_bps: r.bestDayMaxBps,
    profit_split_bps: r.profitSplitBps,
    target: usd(f.target),
    program_daily_floor: usd(f.programDaily),
    program_drawdown_floor: usd(f.programDrawdown),
    guardrails: p,
    your_daily_floor: usd(f.daily),
    your_drawdown_floor: usd(f.drawdown),
    signup_url: refUrl,
  };
};

export const resultView = (r: BacktestResult, rules: ProgramRules, detail: boolean) => {
  const room = headroomBps(r, rules);
  return {
    verdict: r.verdict,
    from: r.from,
    to: r.to,
    bars: r.bars,
    net_pnl: usd(r.netPnl),
    final_equity: usd(r.finalEquity),
    trades: r.trades.length,
    wins: r.wins,
    trading_days: r.tradingDays,
    worst_drawdown_bps: r.worstDrawdownBps,
    worst_day_bps: r.worstDayBps,
    best_day_share_bps: r.bestDayShareBps,
    guardrail_pauses: r.guardrailPauses,
    room_left: { daily_bps: room.daily, drawdown_bps: room.drawdown },
    ...(detail
      ? {
          curve: r.curve.map((c) => ({ at: c.at, equity: usd(c.equity) })),
          recent_trades: r.trades.slice(-50).map((t) => ({ symbol: t.symbol, side: t.side, opened_at: t.openedAt, closed_at: t.closedAt, entry: price(t.entry), exit: price(t.exit), size: size(t.size), pnl: usd(t.pnl), reason: t.reason, because: t.because })),
        }
      : {}),
  };
};

/** The day's levels to draw or read: the numbers a file reads, to eight figures. */
const levelsView = (v: DayView, rows: boolean) => {
  const short = (all: readonly (number | null)[]): (number | null)[] => all.map((x) => (x === null ? null : Number(x.toPrecision(8))));
  const one = (x: number): number => Number(x.toPrecision(8));
  return {
    vwap: short(v.vwap),
    sigma: short(v.sigma),
    before: { poc: short(v.before.poc), high: short(v.before.high), low: short(v.before.low) },
    days: v.days.map((d) => ({ from: d.from, to: d.to, done: d.done, poc: one(d.poc), high: one(d.high), low: one(d.low), ...(rows ? { row: one(d.row), rows: d.rows.map(([p, k]) => [one(p), k]) } : {}) })),
    note: "One value a bar, as it stood when that bar closed: vwap and sigma of the UTC day so far, and before: what the day before ended with. days: each day's own profile, which was not known until that day was over. null: a bar or a volume was missing.",
  };
};
interface Drawn {
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly columns: string[];
  readonly candles: [number, number, number, number, number][];
  readonly levels?: ReturnType<typeof levelsView>;
}

/** Equity as at most about forty points, bps from the start. */
export const curveOf = (r: BacktestResult, rules: ProgramRules): number[] => {
  const every = Math.max(1, Math.ceil(r.curve.length / 40));
  return r.curve.filter((_, n) => n % every === 0 || n === r.curve.length - 1).map((c) => Math.round(Number(((c.equity - rules.accountSize) * 10_000n) / rules.accountSize)));
};
export const round = (v: number, places: number): number => Number(v.toFixed(places));
const edgeView = (e: Edge) => ({ trades: e.trades, wins: e.wins, expectancy_r: round(e.expectancy, 3), sharpe_per_trade: round(e.sharpe, 3) });
const sizingView = (s: Sizing) => ({ basis: s.basis, full_kelly_bps: s.kellyBps, confidence_bps: s.confidenceBps, risk_per_trade_bps: s.riskBps });

const FAILURE: Record<ProofFailure, string> = {
  test_too_few: `The test pieces made fewer than ${String(MIN_TEST_TRADES)} trades, too few to judge.`,
  test_lost: "The test pieces lost money after fees.",
  test_breached: "A test piece broke the program's limits.",
  sealed_too_few: `The sealed piece made fewer than ${String(MIN_SEALED_TRADES)} trades.`,
  sealed_lost: "The sealed piece lost money after fees.",
  sealed_breached: "The sealed piece broke the program's limits.",
};
const proofView = (p: Proof) => ({
  passed: p.passed,
  reasons: p.failures.map((f) => FAILURE[f]),
  rounds: p.rounds.map((r) => ({ train_from: r.trainFrom, test_from: r.testFrom, test_to: r.testTo, sizing: sizingView(r.sizing), test: edgeView(r.test), return_bps: r.returnBps, breached: r.breached, curve: r.curve })),
  test: edgeView(p.test),
  sizing: sizingView(p.sizing),
  sealed_from: p.sealedFrom,
  to: p.to,
  // Headline numbers only: its trades and curve stay sealed, so nobody can tune to them.
  sealed: p.sealed === null ? null : { ...edgeView(p.sealed.edge), return_bps: p.sealed.returnBps, breached: p.sealed.breached },
});

/** A forward paper run must last this long: twelve hours, or six bars when bars are longer. */
export const forwardMs = (tf: Timeframe): number => Math.max(12 * 3_600_000, 6 * BAR_MS[tf]);

export const orderView = (o: OrderRow) => ({
  id: o.id,
  kind: o.kind,
  side: o.side,
  size: size(BigInt(o.size)),
  status: o.status,
  price: o.price === null ? null : price(BigInt(o.price)),
  stop: o.stop === null ? null : price(BigInt(o.stop)),
  take: o.take === null ? null : price(BigInt(o.take)),
  pnl: o.pnl === null ? null : usd(BigInt(o.pnl)),
  reason: o.reason,
  note: o.note,
  created_at: o.createdAt,
});

export class ExecutionService {
  constructor(private readonly d: ExecutionDeps) {}

  private refUrl(): string | null {
    return this.d.refCode === null ? null : `${GARUDA.site ?? ""}/?ref=${this.d.refCode}`;
  }

  /**
   * Where people can trade, and how to open an account. The link is Cognis's own when it has
   * one, with what Cognis earns said beside it; otherwise it is the plain site (MN-VN-3).
   */
  venues() {
    const ref = this.refUrl();
    const gates = { garudaKey: this.d.vault !== null, pumpfunLive: this.d.pumpLive === true };
    const list: readonly VenueInfo[] = this.d.venueAdapters?.list().map((a) => a.info) ?? VENUES;
    return list.map((v) => ({
      id: v.id,
      name: v.name,
      status: v.status,
      kind: v.kind,
      chain: v.chain,
      capabilities: v.capabilities,
      integration: v.integration,
      paper_only: isPaperOnly(v, gates),
      trades: v.trades,
      about: v.about,
      key_prefix: v.keyPrefix,
      signup: v.site === null ? null : v.referral && ref !== null ? { url: ref, affiliate: true, disclosure: AFFILIATE_NOTE } : { url: v.site, affiliate: false, disclosure: null },
    }));
  }

  /** Garuda's tiers as published now, the guardrails Cognis would start with, and the link. */
  async programs(): Promise<Result<unknown>> {
    try {
      const { value: rules, at, current } = await this.d.store.rules();
      const url = this.refUrl();
      return ok({
        as_of: at,
        current,
        venue: { id: "garuda", name: "Garuda", site: "https://garuda.markets", market: "Phoenix Perps on Solana" },
        programs: rules.map((r) => programView(r, r.id === PHOENIX.id ? null : url)),
        referral: url === null ? null : { url, disclosure: AFFILIATE_NOTE },
        terms: ["Your own strategy is allowed. Third-party copy trading and latency arbitrage are not.", "Garuda's API trades evaluation accounts. It refuses funded accounts, so Cognis cannot trade one."],
      });
    } catch (e) {
      return fail(unreachable(e));
    }
  }

  async markets(): Promise<Result<unknown>> {
    try {
      return ok((await this.d.store.markets()).value.map((m) => ({ symbol: m.symbol, class: m.class, max_leverage: m.maxLeverage, tradable: m.tradable })));
    } catch (e) {
      return fail(unreachable(e));
    }
  }

  schema() {
    return {
      notes: "Send a playbook as {source, params?, universe?}: source is a strategy file in the Python syntax below. Position size comes from the stop and risk_per_trade; the guardrails can only make it smaller. It reads closed bars only.",
      language: LANGUAGE,
      examples: EXAMPLES,
      max_universe: MAX_UNIVERSE,
      tokens: { language: TOKEN_LANGUAGE, examples: TOKEN_EXAMPLES, notes: "For venue pumpfun. Send {source, params} to preview_token_hunt, then start_token_hunt." },
      older_rules: { schema: playbookJsonSchema(), example: EXAMPLE_PLAYBOOK, notes: "The older form, still accepted: a flat list of rules for one market." },
    };
  }

  validate(input: unknown) {
    const file = parsedFile(input);
    if (file !== null && venueOf(file.source) === TOKEN_VENUE) {
      const r = parseTokenFile(file.source, file.params);
      if (!r.ok) return { valid: false, issues: r.issues, example: { source: TOKEN_EXAMPLES[0]?.source ?? "" } };
      const { hunt } = r;
      const g = hunt.guardrails;
      return { valid: true, issues: [], name: hunt.name, universe: [], timeframe: "", file: null, token: { about: hunt.script.about, launchpads: hunt.filters.launchpads, signals: hunt.script.signals, params: hunt.script.params.map(paramView), money: { bankroll_sol: g.bankroll_sol, per_trade_sol: g.per_trade_sol, daily_loss_sol: g.daily_loss_sol, total_loss_sol: g.total_loss_sol, max_open: g.max_open } } };
    }
    const r = parsePlaybook(input);
    return r.ok ? { valid: true, issues: [], ...headView(r.playbook) } : { valid: false, issues: r.issues, example: r.example };
  }

  async create(userId: string, input: unknown, createdBy: string, id: string | null): Promise<Result<unknown>> {
    const parsed = parsePlaybook(input);
    if (!parsed.ok) return fail(appError("invalid_input", parsed.issues[0]?.message ?? "invalid playbook", { path: parsed.issues[0]?.path ?? "", fix: whereIn(parsed.issues[0]) ?? "validate_playbook lists every issue; get_playbook_schema has an example" }));
    if (id !== null && (await this.d.repo.playbooks.get(userId, id, null)) === null) return fail(notFound("playbook", "list_playbooks shows yours; omit id to make a new one"));
    const twin = await this.twin(userId, input);
    if (twin !== null) return fail(appError("conflict", `this is ${twin.ref} as it stands, and that version is locked`, { fix: "change something first: a new version has to differ" }));
    const row = { id: id ?? newId("play", this.d.random()), userId, name: parsed.playbook.name, symbol: parsed.playbook.symbol, specJson: JSON.stringify(input), createdBy: createdBy.slice(0, 60), createdAt: this.d.clock.now() };
    const version = await this.d.repo.playbooks.insertNextVersion(row);
    return ok({ playbook: `${row.id}@${String(version)}`, name: row.name, symbol: row.symbol, universe: parsed.playbook.universe });
  }

  /** `validated_on`: the program this version was last validated on, passed or not. */
  private playbookView(r: PlaybookRow, proven: ReadonlyMap<string, string>) {
    const spec: unknown = JSON.parse(r.specJson);
    const p = playbookOf(r);
    // An older playbook is shown as the file that asks for the same trades. Its own rules are what runs.
    const file = parsedFile(spec) ?? { source: sourceOf(spec) ?? "" };
    return { ...headView(p), source: file.source, params: file.params ?? {}, older: p.kind === "rules", validated_on: proven.get(`${r.id}@${String(r.version)}`) ?? null, id: r.id, version: r.version, name: r.name, symbol: r.symbol, spec, created_by: r.createdBy, created_at: r.createdAt, stage: r.stage };
  }

  async list(userId: string) {
    const [rows, proven] = await Promise.all([this.d.repo.playbooks.listLatest(userId), this.d.repo.playbooks.provenOn(userId)]);
    return rows.map((r) => this.playbookView(r, proven));
  }

  async get(userId: string, ref: { id: string; version: number | null }): Promise<Result<unknown>> {
    const r = await this.d.repo.playbooks.get(userId, ref.id, ref.version);
    return r === null ? fail(notFound("playbook", "list_playbooks shows yours")) : ok(this.playbookView(r, await this.d.repo.playbooks.provenOn(userId)));
  }

  /** The locked version a file is a copy of, or null (MN-LP-3). */
  private async twin(userId: string, input: unknown): Promise<{ ref: string; id: string; version: number } | null> {
    const source = parsedFile(input)?.source ?? null;
    let key: string | null = null;
    for (const r of await this.d.repo.playbooks.locked(userId)) {
      const spec: unknown = JSON.parse(r.specJson);
      // Reading a file is slow; most are told apart by their text.
      if ((parsedFile(spec)?.source ?? null) !== source) continue;
      key ??= sameAs(input);
      if (sameAs(spec) === key) return { ref: `${r.id}@${String(r.version)}`, id: r.id, version: r.version };
    }
    return null;
  }

  /** Null when this may be tested; otherwise why not. Varying a locked version is testing it too (MN-LP-3). */
  async closedTo(userId: string, ref: Draft["playbook"], input: unknown): Promise<AppError | null> {
    const at = ref === undefined ? await this.twin(userId, input) : ref;
    const row = at === null ? null : await this.d.repo.playbooks.get(userId, at.id, at.version);
    return row === null || row.stage === "test" ? null : lockedError(`${row.id}@${String(row.version)}`, row.stage);
  }

  /** A saved playbook of this user's, or a draft that is not saved. */
  private async pick(userId: string, i: Draft): Promise<Result<Picked>> {
    let row: PlaybookRow | null = null;
    let input = i.draft;
    if (i.playbook !== undefined) {
      row = await this.d.repo.playbooks.get(userId, i.playbook.id, i.playbook.version);
      if (row === null) return fail(notFound("playbook", "list_playbooks shows yours"));
      input = JSON.parse(row.specJson);
    }
    const passed = i.params !== undefined || i.universe !== undefined;
    if (passed && !isFile(input)) return fail(appError("invalid_input", "only a strategy file takes params and a universe", { path: i.params === undefined ? "universe" : "params", fix: "get_playbook_schema shows how to write one" }));
    const kept = parsedFile(input);
    const file = kept === null || !passed ? kept : { source: kept.source, params: { ...kept.params, ...i.params }, universe: i.universe ?? kept.universe };
    const r = parsePlaybook(file ?? input);
    if (r.ok) return ok({ playbook: r.playbook, row: passed ? null : row, file, input: file ?? input });
    const issue = r.issues[0];
    return fail(appError("invalid_input", issue?.message ?? "invalid playbook", { path: `draft.${issue?.path ?? ""}`, fix: whereIn(issue) ?? "send playbook (a saved id) or draft (a playbook object)" }));
  }

  /** The bars of every market in a universe, oldest first. */
  private async history(p: Needs): Promise<Result<Priced[]>> {
    const symbols = [...p.universe, ...p.beside];
    try {
      const listed = (await this.d.store.markets()).value;
      const missing = symbols.find((s) => !listed.some((m) => m.symbol === s));
      if (missing !== undefined) return fail(notFound(`market ${missing} at Garuda`, "list_venue_markets lists what it trades"));
      const now = this.d.clock.now();
      const markets = await Promise.all(symbols.map(async (symbol): Promise<Priced> => ({ symbol, maxLeverage: listed.find((m) => m.symbol === symbol)?.maxLeverage ?? 0, candles: closedCandles(await this.d.store.history(symbol, p.timeframe, p.volume), p.timeframe, now) })));
      if (p.volume) for (const [k, m] of markets.entries()) {
          const { market, from } = measured(m);
          if (from !== null) markets[k] = { ...market, volumeFrom: from };
        }
      const short = markets.find((m) => m.candles.length < 40);
      if (short?.volumeFrom !== undefined) return fail(noVolume(short.symbol, p.timeframe, short.volumeFrom));
      return short === undefined ? ok(markets) : fail(appError("conflict", `Garuda has only ${String(short.candles.length)} closed ${p.timeframe} bars for ${short.symbol}`, { fix: "use a longer timeframe or another market" }));
    } catch (e) {
      if (e instanceof VolumePending) return fail(appError("conflict", `volumes for ${e.message} are still being collected`, { path: "volume", fix: "try again in a minute" }));
      return fail(unreachable(e));
    }
  }

  private policy(input: Policy | undefined, rules: ProgramRules): Result<Policy> {
    const p = input ?? defaultPolicy(rules);
    const issue = policyIssues(p, rules)[0];
    return issue === undefined ? ok(p) : fail(appError("invalid_input", `policy.${issue.path}: ${issue.message}`, { path: `policy.${issue.path}`, fix: "leave policy out to use the program's default guardrails" }));
  }

  /** Everything a test of a file needs: the file, the rules it is tested under and its bars before the seal. */
  async bench(userId: string, i: z.output<typeof BacktestPlaybookInput>): Promise<Result<Bench>> {
    const picked = await this.pick(userId, i);
    if (!picked.ok) return picked;
    const { playbook, row } = picked.value;
    let rules: ProgramRules | undefined;
    try {
      rules = (await this.d.store.rules()).value.find((r) => r.id === i.program);
    } catch (e) {
      return fail(unreachable(e));
    }
    if (rules === undefined) return fail(notFound(`program ${i.program}`, "list_programs shows the ids"));
    const policy = this.policy(i.policy, rules);
    if (!policy.ok) return policy;
    const h = await this.seen(needsOf(playbook), i.period);
    return h.ok ? ok({ playbook, ref: row === null ? null : `${row.id}@${String(row.version)}`, rules, policy: policy.value, markets: h.value.markets, from: h.value.from, file: picked.value.file, input: picked.value.input }) : h;
  }

  /** The bars a test may read: the seal first, on everything, and then the period (MN-PE-1). */
  private async seen(p: Needs, period: Period | undefined): Promise<Result<{ markets: Priced[]; from: number }>> {
    const h = await this.history(p);
    if (!h.ok) return h;
    const open = beforeSeal(h.value);
    // MN-WL-1: a period asked for by its dates is never quietly shortened.
    const late = period?.from === undefined ? undefined : h.value.find((m) => m.volumeFrom !== undefined && m.volumeFrom > (period.from ?? 0));
    if (late?.volumeFrom !== undefined) return fail(noVolume(late.symbol, p.timeframe, late.volumeFrom));
    const span = within(open, period, p.timeframe);
    if (period === undefined || span.bars >= MIN_PERIOD_BARS) return ok(span);
    const all = within(open, undefined, p.timeframe);
    const day = (at: number): string => new Date(at).toISOString().slice(0, 10);
    return fail(appError("invalid_input", `that period has ${String(span.bars)} ${p.timeframe} bars; a test needs ${String(MIN_PERIOD_BARS)}`, { path: "period", fix: `there are bars from ${day(all.from)} to ${day(all.markets.reduce((m, x) => Math.max(m, x.candles.at(-1)?.time ?? 0), 0))}; newer ones are kept back for validation` }));
  }

  /** When the sealed bars of these markets start: a check never plays from here on (MN-VF-2). */
  async sealAt(p: Playbook): Promise<Result<number>> {
    const h = await this.history(needsOf(p));
    return h.ok ? ok(beforeSeal(h.value).reduce((m, x) => Math.max(m, (x.candles.at(-1)?.time ?? 0) + BAR_MS[p.timeframe]), 0)) : h;
  }

  /** What it takes to run this backtest again, and the fingerprint of all of it. */
  private async recordOf(b: Bench, r: BacktestResult): Promise<z.output<typeof BacktestRecord>> {
    const { timeframe } = b.playbook;
    const bars = await Promise.all(
      b.markets.flatMap((m) => {
        const range = rangeOf(m.candles, timeframe);
        return range === null ? [] : [sha256Hex(csvOf(m.candles, usesOf(b.playbook).volume)).then((sha256) => ({ symbol: m.symbol, max_leverage: m.maxLeverage, ...range, sha256 }))];
      }),
    );
    const body: RecordBody = { format: FORMAT, engine: ENGINE, strategy: b.input, timeframe, program: b.rules, policy: b.policy, period: { from: r.from, to: r.to }, bars, result: resultOf(r) };
    return { ...body, fingerprint: await sha256Hex(canonicalJson(body)) };
  }

  async backtest(userId: string, i: z.output<typeof BacktestPlaybookInput>): Promise<Result<unknown>> {
    const b = await this.bench(userId, i);
    if (!b.ok) return b;
    const { playbook, rules, policy, markets: seen, ref, from } = b.value;
    const closed = await this.closedTo(userId, i.playbook, b.value.input);
    if (closed !== null) return fail(closed);
    const r = runBacktest({ playbook, rules, policy, markets: seen, from });
    const record = await this.recordOf(b.value, r);
    const covers = (m: Priced) => coverage(m.candles.filter((c) => c.time >= from), playbook.timeframe);
    const scores = rMultiples(r.trades);
    const { timeframe } = playbook;
    const each = seen.filter((m) => playbook.universe.includes(m.symbol)).map((m) => {
      const trades = r.trades.filter((t) => t.symbol === m.symbol);
      return { view: { symbol: m.symbol, ...covers(m), trades: trades.length, wins: trades.filter((t) => t.pnl > 0n).length, pnl: usd(trades.reduce((sum, t) => sum + t.pnl, 0n)) }, regimes: byRegime(trades, m.candles, timeframe) };
    });
    // The market to draw when only one is drawn.
    const busiest = each.reduce<{ symbol: string; trades: number }>((a, e) => (e.view.trades > a.trades ? e.view : a), { symbol: playbook.symbol, trades: 0 }).symbol;
    const regimes = REGIMES.map((regime) => {
      const mine = each.flatMap((e) => e.regimes.filter((g) => g.regime === regime));
      return { regime, trades: mine.reduce((n, g) => n + g.trades, 0), wins: mine.reduce((n, g) => n + g.wins, 0), pnl: usd(mine.reduce((sum, g) => sum + g.pnl, 0n)) };
    });
    const reply = { label: "Simulated", ...untested(playbook), playbook: ref, symbol: busiest, universe: playbook.universe, timeframe, program: programView(rules, this.refUrl()), policy, result: resultView(r, rules, true), markets: each.map((e) => e.view), data: seen[0] === undefined ? coverage([], timeframe) : covers(seen[0]), fingerprint: record.fingerprint, regimes, edge: edgeView(edgeOf(scores)), sizing: sizingView(sizeByEdge(scores, Math.min(playbook.riskBps, policy.risk_per_trade_bps))) };
    const recordJson = canonicalJson(record);
    if (ref !== null) {
      const [id = "", version = ""] = ref.split("@");
      const summary: TestSummary = { net_pnl: usd(r.netPnl), trades: r.trades.length, wins: r.wins, verdict: r.verdict, worst_drawdown_bps: r.worstDrawdownBps, from: r.from, to: r.to };
      const kept = await this.d.repo.playbooks.saveTest({ id: newId("test", this.d.random()), userId, playbookId: id, version: Number(version), program: rules.id, fingerprint: record.fingerprint, summaryJson: JSON.stringify(summary), resultJson: JSON.stringify(reply), recordJson: recordJson.length > MAX_KEPT ? null : recordJson, at: this.d.clock.now() });
      // Its validation began while this ran.
      if (!kept) return fail(lockedError(ref, "validating"));
    }
    return ok({ ...reply, ...(i.record === true ? { record: z.unknown().parse(JSON.parse(recordJson)) } : {}) });
  }

  /**
   * One playbook over markets, bar lengths, stops and targets, ranked by how hard each result is
   * to explain by luck. Every test stops before the seal (MN-SW-1).
   */
  async sweep(userId: string, i: z.output<typeof SweepInput>): Promise<Result<unknown>> {
    const picked = await this.pick(userId, i);
    if (!picked.ok) return picked;
    const closed = await this.closedTo(userId, i.playbook, picked.value.input);
    if (closed !== null) return fail(closed);
    const { playbook, row } = picked.value;
    let rules: ProgramRules | undefined;
    try {
      rules = (await this.d.store.rules()).value.find((r) => r.id === i.program);
    } catch (e) {
      return fail(unreachable(e));
    }
    if (rules === undefined) return fail(notFound(`program ${i.program}`, "list_programs shows the ids"));
    const policy = this.policy(i.policy, rules);
    if (!policy.ok) return policy;
    const timeframes = [...new Set(i.timeframes ?? [playbook.timeframe])];
    // One test a market when markets are named; otherwise the whole universe at once.
    const universes = i.symbols === undefined ? [playbook.universe] : [...new Set(i.symbols)].map((x) => [x]);
    const planned = this.versions(picked.value, i);
    if (!planned.ok) return planned;
    const { axes, tries, own } = planned.value;
    const count = universes.length * timeframes.length * tries.length;
    if (count > MAX_TESTS) return fail(appError("invalid_input", `that is ${String(count)} tests; at most ${String(MAX_TESTS)} at once`, { path: "symbols", fix: "send fewer markets or one bar length, and call again for the rest" }));
    const tests: { score: number; view: unknown }[] = [];
    const markets: unknown[] = [];
    const skipped: { symbol: string; timeframe: Timeframe; why: string }[] = [];
    for (const universe of universes)
      for (const timeframe of timeframes) {
        const symbol = universe.join(", ");
        const h = await this.seen(needsOf({ ...playbook, symbol: universe[0] ?? "", universe, timeframe }), i.period);
        if (!h.ok) {
          skipped.push({ symbol, timeframe, why: h.error.message });
          continue;
        }
        const { markets: seen, from } = h.value;
        for (const m of seen) markets.push({ symbol: m.symbol, timeframe, ...coverage(m.candles.filter((c) => c.time >= from), timeframe) });
        for (const v of tries) {
          const p: Playbook = { ...v.playbook, symbol: universe[0] ?? "", universe, timeframe };
          const r = runBacktest({ playbook: p, rules, policy: policy.value, markets: seen, from });
          const e = edgeOf(rMultiples(r.trades));
          const ranked = e.trades >= MIN_RANKED_TRADES;
          tests.push({
            score: ranked ? tOf(e) : -Infinity,
            view: { symbol, timeframe, x: v.x, y: v.y, ...(playbook.kind === "rules" ? { stop_loss_pct: v.x, take_profit_pct: v.y } : {}), own: v.x === own.x && v.y === own.y && symbol === playbook.universe.join(", ") && timeframe === playbook.timeframe, verdict: r.verdict, net_pnl: usd(r.netPnl), trades: e.trades, wins: r.wins, worst_drawdown_bps: r.worstDrawdownBps, expectancy_r: round(e.expectancy, 3), t: ranked ? round(tOf(e), 2) : null, curve: curveOf(r, rules) },
          });
        }
      }
    if (tests.length === 0) return fail(appError("conflict", skipped[0]?.why ?? "no market had enough bars", { fix: "try another market or a longer bar length" }));
    tests.sort((a, b) => (a.score === b.score ? 0 : b.score > a.score ? 1 : -1));
    const bar = luckBar(tests.length);
    const best = tests[0]?.score ?? -Infinity;
    return ok({
      label: "Simulated",
      ...untested(playbook),
      playbook: row === null ? null : `${row.id}@${String(row.version)}`,
      name: playbook.name,
      program: { id: rules.id, name: rules.name },
      policy: policy.value,
      tests_run: tests.length,
      luck_bar: round(bar, 2),
      beats_luck: best > bar,
      note: `The best of ${String(tests.length)} tests with no edge at all lands near t = ${bar.toFixed(1)}. ${best > bar ? "The best here is above that. Validate it before believing it." : "None here is clearly above that."}`,
      markets,
      skipped,
      axes: axes.map((x) => ({ name: x.name, label: x.label })),
      ...(i.map_part === undefined ? {} : { map: { xs: axes[0]?.values ?? [], ys: axes[1]?.values ?? [], parts: Math.min(MAP_PARTS, axes[0]?.values.length ?? 0) } }),
      tests: tests.map((t) => t.view),
    });
  }

  /** The versions of a playbook one sweep tries: a file's over two of its variables, older rules' over stop and target. */
  private versions(picked: Picked, i: z.output<typeof SweepInput>): Result<{ axes: Axis[]; tries: { x: number; y: number | null; playbook: Playbook }[]; own: { x: number; y: number | null } }> {
    const { playbook, file } = picked;
    const empty = appError("invalid_input", "this map has fewer parts", { path: "map_part", fix: "ask for a lower part; the first part's map says how many there are" });
    if (playbook.kind === "rules") {
      if (i.over !== undefined) return fail(appError("invalid_input", "only a strategy file has variables to sweep", { path: "over" }));
      const [stop, take] = [playbook.stopBps / 100, playbook.takeBps === null ? null : playbook.takeBps / 100];
      const tries = i.map_part === undefined ? variants(stop, take, playbook.side) : mapPart(stop, take, playbook.side, i.map_part);
      const all = mapOf(stop, take, playbook.side);
      const axis = (name: string, label: string, values: number[], own: number): Axis => ({ name, label, values, own: values.indexOf(own) });
      return tries.length === 0
        ? fail(empty)
        : ok({ axes: [axis("stop_loss_pct", "Stop, %", all.stops, stop), axis("take_profit_pct", "Target, %", all.takes, take ?? -1)], own: { x: stop, y: take }, tries: tries.map((v) => ({ x: v.stop, y: v.take, playbook: { ...playbook, stopBps: Math.round(v.stop * 100), takeBps: Math.round(v.take * 100) } })) });
    }
    const ranged = playbook.script.params.filter((p) => p.range !== null);
    const chosen = i.over === undefined ? ranged.slice(0, 2) : i.over.map((n) => ranged.find((p) => p.name === n));
    const axes: Axis[] = [];
    for (const p of chosen) {
      const axis = p === undefined ? null : axisOf(p);
      if (axis === null) return fail(appError("invalid_input", "the file has no such number to sweep", { path: "over", fix: `its variables with a range: ${ranged.map((q) => q.name).join(", ") || "none"}` }));
      axes.push(axis);
    }
    const [x, y = null] = axes;
    if (x === undefined || file === null) return fail(appError("invalid_input", "the file has no variables with a range to sweep", { path: "draft.source", fix: "add one at the top, as in length = param(14, min=2, max=50)" }));
    const pairs = i.map_part === undefined ? pairsNear(x, y) : pairsPart(x, y, i.map_part);
    if (pairs.length === 0) return fail(empty);
    const tries: { x: number; y: number | null; playbook: Playbook }[] = [];
    for (const pair of pairs) {
      const r = parseFile({ ...file, params: { ...file.params, [x.name]: pair.x, ...(y === null || pair.y === null ? {} : { [y.name]: pair.y }) } });
      // Some pairs make no sense together, such as a stop the language refuses. They are left out.
      if (r.ok) tries.push({ ...pair, playbook: r.playbook });
    }
    return tries.length === 0 ? fail(appError("conflict", "none of these values gives a file that can run", { path: "over" })) : ok({ axes, tries, own: { x: x.values[x.own] ?? NaN, y: y === null ? null : (y.values[y.own] ?? NaN) } });
  }

  /** Makes a running deployment's guardrails tighter; what would loosen one is ignored (MN-GR-1). */
  async tighten(userId: string, i: z.output<typeof TightenInput>): Promise<Result<unknown>> {
    const d = await this.d.repo.deployment(userId, i.deployment);
    if (d === null) return fail(notFound("deployment", "list_deployments shows yours"));
    if (d.status !== "active") return fail(appError("conflict", "it is not running", { fix: "set guardrails when you start the next one" }));
    const next = policyJson(tighter(policyOf(d), PolicyInput.partial().parse(i.policy)));
    if (next === d.policyJson) return fail(appError("invalid_input", "nothing there is tighter than now", { path: "policy", fix: "guardrails on a running deployment can only be tightened" }));
    const done = await this.d.repo.replacePolicy(userId, d.id, d.policyJson, next, { at: this.d.clock.now(), kind: "started", text: "You tightened the guardrails. They apply from the next step." });
    return done ? ok({ deployment: d.id, policy: PolicyInput.parse(JSON.parse(next)), note: d.mode === "paper" ? "In force from the next step. This run no longer counts towards going live: it is not the one that was validated." : "In force from the next step." }) : fail(appError("conflict", "it changed while you were editing", { fix: "read it again and retry" }));
  }

  /** What the record supports risking per trade, from the validation's test trades and the run's own (MN-KS-1 to 4). */
  private async sizing(d: DeploymentRow, row: PlaybookRow | null, state: ExecState, orders: readonly OrderRow[]) {
    const proof = await this.d.repo.playbooks.proof(d.userId, d.playbookId, d.playbookVersion, programOf(d).id);
    const kept = proof?.passed === true ? KeptTests.parse(JSON.parse(proof.resultJson)).test : null;
    const tests: Edge = kept === null ? NO_TESTS : { trades: kept.trades, wins: kept.wins, expectancy: kept.expectancy_r, sharpe: kept.sharpe_per_trade };
    const filled = orders
      .filter((o) => o.status === "filled" && o.price !== null)
      .map((o): FilledOrder => ({ kind: o.kind, size: BigInt(o.size), price: BigInt(o.price ?? "0"), stop: o.stop === null ? null : BigInt(o.stop), pnl: o.pnl === null ? null : BigInt(o.pnl), balanceBefore: BigInt(o.balanceBefore) }))
      .reverse();
    const run = runScores(filled, state.memory.open === null ? (state.seen?.balance ?? null) : null);
    const cap = Math.min(policyOf(d).risk_per_trade_bps, row === null ? Infinity : playbookOf(row).riskBps);
    const { edge, sizing } = sizeTogether(tests, run, cap);
    const now = Math.min(cap, d.riskBps ?? cap);
    const { equity } = figuresOf(d, state);
    const part = (bps: number) => ({ bps, usd: usd(bpsOf(equity, bps)) });
    const say = edge.trades < MIN_SIZED_TRADES ? "Too few trades to size." : sizing.basis === "none" ? "No edge to size: the average trade lost." : sizing.basis === "unproven" ? "The edge is not clear enough to size yet." : null;
    return {
      now: part(now),
      /** Null while the record supports no size of its own. */
      supports: sizing.basis === "measured" ? part(sizing.riskBps) : null,
      full_kelly: edge.trades >= MIN_SIZED_TRADES && sizing.basis !== "none" ? part(sizing.kellyBps) : null,
      limit: part(cap),
      /** The size to use on this record: a small starter while there is nothing to go by. */
      use: part(sizing.riskBps),
      say,
      test_trades: tests.trades,
      run_trades: run.length,
      note: "Full Kelly is for comparison only, never a size to use. The test trades come from bars that could be seen while the strategy was made. The sealed final test is left out.",
    };
  }

  /**
   * Sets what a running strategy risks per trade. Anyone acting for the person may lower it; raising it
   * is `bySelf`, reached only from the web app's own route, and stops at what the record supports (MN-KS-2).
   */
  async resize(userId: string, i: z.output<typeof ResizeInput>, bySelf: boolean): Promise<Result<unknown>> {
    const d = await this.d.repo.deployment(userId, i.deployment);
    if (d === null) return fail(notFound("deployment", "list_deployments shows yours"));
    if (d.status !== "active") return fail(appError("conflict", "it is not running", { path: "deployment" }));
    const [row, orders] = await Promise.all([this.d.repo.playbooks.runnable(userId, d.playbookId, d.playbookVersion, d.mode), this.d.repo.orders(d.id, SCORED_ORDERS)]);
    const s = await this.sizing(d, row, decodeState(d.stateJson), orders);
    const pct = (bps: number): string => `${(bps / 100).toFixed(2)}%`;
    if (i.risk_bps === s.now.bps) return fail(appError("invalid_input", `it already risks ${pct(s.now.bps)} a trade`, { path: "risk_bps" }));
    if (i.risk_bps > s.now.bps && !bySelf) return fail(appError("conflict", "only the user can raise a running strategy's size, in the web app", { path: "risk_bps", fix: "ask them to open the run and press the size button" }));
    if (i.risk_bps > s.now.bps && i.risk_bps > s.use.bps) return fail(appError("invalid_input", `its record supports ${pct(s.use.bps)} a trade at most`, { path: "risk_bps" }));
    const done = await this.d.repo.resize(userId, d.id, d.riskBps, i.risk_bps, { at: this.d.clock.now(), kind: "started", text: `Risk per trade set to ${pct(i.risk_bps)}, from ${pct(s.now.bps)}. It applies to the next trade.` });
    return done ? ok({ deployment: d.id, risk_bps: i.risk_bps, note: "It applies to the next trade. An open trade keeps its size." }) : fail(appError("conflict", "it changed while you were looking", { fix: "read it again and retry" }));
  }

  /**
   * A strategy file on real bars, to look at: its lines, where its signals were true and where it
   * would ask for a trade when flat.
   */
  async inspect(userId: string, i: z.output<typeof InspectInput>): Promise<Result<unknown>> {
    const picked = await this.pick(userId, i);
    if (!picked.ok) return picked;
    const { playbook } = picked.value;
    if (playbook.kind !== "script") return fail(appError("invalid_input", "only a strategy file can be inspected", { fix: "get_playbook shows an older one as a file" }));
    const symbol = i.symbol ?? playbook.symbol;
    if (!playbook.universe.includes(symbol)) return fail(appError("invalid_input", `${symbol} is not in this file's universe`, { path: "symbol", fix: `one of ${playbook.universe.join(", ")}` }));
    // The same bars, and the same seal, as a backtest of this universe (MN-SF-10).
    const h = await this.history(needsOf(playbook));
    if (!h.ok) return h;
    const open = beforeSeal(h.value);
    const all = open.find((m) => m.symbol === symbol)?.candles ?? [];
    if (all.length === 0) return fail(appError("conflict", `${symbol} has no bars before the sealed fifth`, { fix: "use a longer timeframe or another market" }));
    const from = Math.max(0, all.length - i.bars);
    const shown = playbook.script.look(tapeFor(playbook, all, othersOf(open)), from, all.length - 1, symbol);
    const n = (v: bigint): number => Number(price(v));
    const time = (k: number): number => all[k]?.time ?? 0;
    return ok({
      symbol,
      timeframe: playbook.timeframe,
      columns: ["time", "open", "high", "low", "close"],
      candles: all.slice(from).map((c) => [c.time, n(c.open), n(c.high), n(c.low), n(c.close)]),
      plots: shown.plots.map((p) => ({ label: p.label, values: p.values.map((v) => (v === null ? null : Number(v.toPrecision(8)))) })),
      signals: shown.signals.map((s) => ({ name: s.name, times: s.on.map(time) })),
      asks: shown.asks.map((a) => ({ time: time(a.i), side: a.side, because: a.because })),
      sealed_from: time(all.length - 1) + BAR_MS[playbook.timeframe],
      note: "Bars from sealed_from on are kept for the final test and are not shown. asks are where the file would open a trade if it held none; backtest_playbook and the guardrails decide what is really traded.",
    });
  }

  /** Every closed bar a test of this market would start from, with volumes. */
  bars = (symbol: string, timeframe: Timeframe): Promise<Result<Priced[]>> => this.history({ universe: [symbol], beside: [], timeframe, volume: true });

  /** Prices for a chart: numbers to draw with, never to count money with. `rows` adds each day's whole profile. */
  async chart(i: z.input<typeof CandlesInput>, rows = false): Promise<Result<Drawn>> {
    try {
      const { symbol, timeframe, bars, to, levels } = CandlesInput.parse(i);
      const asked = levels && hasDays(timeframe);
      const all = await this.d.store.latest(symbol, timeframe, bars + (asked ? leadFor(timeframe) : 0), to ?? null);
      const from = Math.max(0, all.length - bars);
      const candles = all.slice(from);
      if (candles.length === 0) return fail(notFound(`prices for ${i.symbol}`, "list_venue_markets shows what Garuda trades"));
      const n = (v: bigint): number => Number(price(v));
      return ok({
        symbol,
        timeframe,
        columns: ["time", "open", "high", "low", "close"],
        candles: candles.map((c) => [c.time, n(c.open), n(c.high), n(c.low), n(c.close)]),
        ...(asked ? { levels: levelsView(dayView(all, timeframe, from), rows) } : {}),
      });
    } catch (e) {
      return fail(unreachable(e));
    }
  }

  async stored() {
    const series = await this.d.store.totals();
    return { bars: series.reduce((sum, s) => sum + s.bars, 0), series };
  }

  csv = (symbol: string, timeframe: Timeframe, from: number, to: number, volume = false): AsyncGenerator<string> => this.d.store.csv(symbol, timeframe, from, to, price, volume);

  /** A basket of the user's playbooks with a loss floor, on the bars before the seal (MN-SP-1). */
  async product(userId: string, i: z.output<typeof ProductInput>): Promise<Result<unknown>> {
    const legs: { ref: string; name: string; symbol: string; weight: number; result: BacktestResult; start: bigint }[] = [];
    let rules: ProgramRules | undefined;
    try {
      rules = (await this.d.store.rules()).value.find((r) => r.id === i.program);
    } catch (e) {
      return fail(unreachable(e));
    }
    if (rules === undefined) return fail(notFound(`program ${i.program}`, "list_programs shows the ids"));
    for (const l of i.legs) {
      const row = await this.d.repo.playbooks.get(userId, l.playbook.id, l.playbook.version);
      if (row === null) return fail(notFound("playbook", "list_playbooks shows yours"));
      const playbook = playbookOf(row);
      const h = await this.history(needsOf(playbook));
      if (!h.ok) return h;
      legs.push({ ref: `${row.id}@${String(row.version)}`, name: row.name, symbol: row.symbol, weight: l.weight_pct / 100, start: rules.accountSize, result: runBacktest({ playbook, rules, policy: defaultPolicy(rules), markets: beforeSeal(h.value) }) });
    }
    const floor = 1 - i.max_loss_pct / 100;
    // Bars of different lengths reach back differently: start where every leg has begun.
    const from = Math.max(...legs.map((l) => l.result.from));
    const points = basket(
      legs.map((l) => {
        const inside = l.result.curve.filter((c) => c.at >= from);
        const base = Number(inside[0]?.equity ?? l.start);
        return { weight: l.weight, points: inside.map((c) => ({ at: c.at, value: Number(c.equity) / base })) };
      }),
      floor,
      i.multiplier,
    );
    const last = points.at(-1);
    const bps = (v: number): number => Math.round((v - 1) * 10_000);
    return ok({
      label: "Simulated",
      program: { id: rules.id, name: rules.name },
      max_loss_pct: i.max_loss_pct,
      multiplier: i.multiplier,
      floor_bps: bps(floor),
      from,
      to: last?.at ?? from,
      return_bps: last === undefined ? 0 : bps(last.value),
      plain_return_bps: last === undefined ? 0 : bps(last.plain),
      worst_fall_bps: Math.round(deepestFall(points.map((p) => p.value)) * 10_000),
      plain_worst_fall_bps: Math.round(deepestFall(points.map((p) => p.plain)) * 10_000),
      held_floor: points.every((p) => p.value >= floor - 1e-9),
      legs: legs.map((l) => ({ playbook: l.ref, name: l.name, symbol: l.symbol, weight_pct: Math.round(l.weight * 100), return_bps: Number((l.result.netPnl * 10_000n) / l.start), trades: l.result.trades.length })),
      curve: points.map((p) => ({ at: p.at, value_bps: bps(p.value), plain_bps: bps(p.plain), invested_pct: Math.round(p.invested * 100) })),
      note: "The floor is a rule for cutting back, not a promise: a jump in price can go through it.",
    });
  }

  /** Each leg on paper, its risk cut to its weight (MN-SP-2). Legs that cannot start say why. */
  async startProduct(userId: string, i: z.output<typeof ProductInput>): Promise<Result<unknown>> {
    let rules: ProgramRules | undefined;
    try {
      rules = (await this.d.data.rules()).find((r) => r.id === i.program);
    } catch (e) {
      return fail(unreachable(e));
    }
    if (rules === undefined) return fail(notFound(`program ${i.program}`, "list_programs shows the ids"));
    const base = defaultPolicy(rules);
    const started: unknown[] = [];
    const refused: { playbook: string; why: string }[] = [];
    for (const l of i.legs) {
      const policy: Policy = { ...base, risk_per_trade_bps: Math.max(1, Math.floor((base.risk_per_trade_bps * l.weight_pct) / 100)), drawdown_stop_bps: Math.min(base.drawdown_stop_bps, Math.round(i.max_loss_pct * 100)) };
      const r = await this.start(userId, { playbook: l.playbook, mode: "paper", program: i.program, policy });
      if (r.ok) started.push(r.value);
      else refused.push({ playbook: l.playbook.id, why: r.error.message });
    }
    const first = refused[0];
    return started.length === 0 && first !== undefined ? fail(appError("conflict", first.why, { fix: "list_deployments shows what is running" })) : ok({ started, refused });
  }

  /** Runs a listed playbook on paper for someone with access, with its validated guardrails. */
  async startListed(userId: string, row: PlaybookRow, proof: ProofRow): Promise<Result<unknown>> {
    try {
      const rules = (await this.d.data.rules()).find((r) => r.id === proof.program);
      if (rules === undefined) return fail(notFound("program", "Garuda no longer offers the tier it was validated on"));
      const policy = this.policy(PolicyInput.parse(JSON.parse(proof.policyJson)), rules);
      return policy.ok ? await this.launch(userId, row, "paper", null, rules, policy.value) : policy;
    } catch (e) {
      return fail(unreachable(e));
    }
  }

  /** Every tier under its default guardrails, and the cheapest one the playbook fits. */
  async match(userId: string, i: z.output<typeof MatchInput>): Promise<Result<unknown>> {
    const picked = await this.pick(userId, i);
    if (!picked.ok) return picked;
    const closed = await this.closedTo(userId, i.playbook, picked.value.input);
    if (closed !== null) return fail(closed);
    const { playbook, row } = picked.value;
    const h = await this.seen(needsOf(playbook), i.period);
    if (!h.ok) return h;
    let programs: ProgramRules[];
    try {
      // An account of one's own is not a challenge to be matched with.
      programs = (await this.d.store.rules()).value.filter((r) => r.id !== PHOENIX.id);
    } catch (e) {
      return fail(unreachable(e));
    }
    const { markets: seen, from } = h.value;
    const out = programs.map((rules) => {
      const policy = defaultPolicy(rules);
      return { rules, policy, r: runBacktest({ playbook, rules, policy, markets: seen, from }) };
    });
    const fits = out.filter((o) => {
      const room = headroomBps(o.r, o.rules);
      return o.r.verdict !== "breached" && o.r.verdict !== "no_trades" && o.r.netPnl > 0n && room.daily >= COMFORT_BPS && room.drawdown >= COMFORT_BPS;
    });
    const best = fits.reduce<(typeof fits)[number] | null>((a, b) => (a === null || b.rules.fee < a.rules.fee ? b : a), null);
    return ok({
      label: "Simulated",
      ...untested(playbook),
      playbook: row === null ? null : `${row.id}@${String(row.version)}`,
      suggested: best?.rules.id ?? null,
      why: best === null ? "No tier fits: on this history the playbook lost money, did not trade, or came within a quarter of a limit." : "The cheapest tier where it made money and kept at least a quarter of both limits in hand on this history.",
      tiers: out.map((o) => ({ program: programView(o.rules, this.refUrl()), result: resultView(o.r, o.rules, false) })),
      referral: this.refUrl() === null ? null : { url: this.refUrl(), disclosure: AFFILIATE_NOTE },
    });
  }

  /** Runs the validation loop on a saved version and keeps the outcome (MN-VAL-1). */
  async prove(userId: string, i: z.output<typeof ProveInput>): Promise<Result<unknown>> {
    const row = await this.d.repo.playbooks.get(userId, i.playbook.id, i.playbook.version);
    if (row === null) return fail(notFound("playbook", "save it first; list_playbooks shows yours"));
    const passed = (): Result<never> => fail(appError("conflict", `${row.id}@${String(row.version)} has already passed validation`, { path: "playbook", fix: "start_deployment runs it on paper; to change it, save a new version" }));
    if (row.stage === "paper" || row.stage === "live") return passed();
    let rules: ProgramRules | undefined;
    try {
      rules = (await this.d.store.rules()).value.find((r) => r.id === i.program);
    } catch (e) {
      return fail(unreachable(e));
    }
    if (rules === undefined) return fail(notFound(`program ${i.program}`, "list_programs shows the ids"));
    const policy = this.policy(i.policy, rules);
    if (!policy.ok) return policy;
    const playbook = playbookOf(row);
    const h = await this.history(needsOf(playbook));
    if (!h.ok) return h;
    // Everything it needs is here: from now on this version takes no more tests (MN-LP-3).
    if (!(await this.d.repo.playbooks.beginValidation(userId, row.id, row.version))) return passed();
    const p = prove({ playbook, rules, policy: policy.value, markets: h.value });
    const sized: Policy = { ...policy.value, risk_per_trade_bps: p.sizing.riskBps };
    const saved: ProofRow = { id: newId("proof", this.d.random()), userId, playbookId: row.id, version: row.version, program: rules.id, policyJson: policyJson(sized), passed: p.passed, opened: p.sealed !== null, resultJson: JSON.stringify(proofView(p)), createdAt: this.d.clock.now() };
    if (!(await this.d.repo.playbooks.settle(saved))) return fail(appError("conflict", "another validation of this version ended first", { path: "playbook", fix: "get_readiness shows how it went" }));
    return ok(await this.proofReply(saved));
  }

  private async proofReply(r: ProofRow) {
    const result: unknown = JSON.parse(r.resultJson);
    const row = await this.d.repo.playbooks.get(r.userId, r.playbookId, r.version);
    return { label: "Simulated", ...(row === null ? {} : untested(playbookOf(row))), proof: r.id, playbook: `${r.playbookId}@${String(r.version)}`, program: r.program, policy: PolicyInput.parse(JSON.parse(r.policyJson)), at: r.createdAt, times_sealed_piece_played: await this.d.repo.playbooks.timesOpened(r.userId, r.playbookId), result };
  }

  /** The paper runs that count towards a live start: same version, tier and guardrails, begun after its first pass in a row. */
  private async forward(userId: string, row: PlaybookRow, proof: ProofRow) {
    const need = forwardMs(playbookOf(row).timeframe);
    const runs = (await this.d.repo.paperRuns(userId, row.id, row.version, proof.policyJson, await this.d.repo.playbooks.passingSince(proof))).filter((r) => programOf(r.row).id === proof.program);
    const views = await Promise.all(
      runs.map(async ({ row: d, ranMs: ran }) => {
        const filled = (await this.d.repo.orders(d.id, 1_000)).filter((o) => o.status === "filled" && o.price !== null);
        const closed = filled.filter((o) => o.kind === "close");
        const net = closed.reduce((sum, o) => sum + BigInt(o.pnl ?? "0"), 0n);
        const fees = filled.reduce((sum, o) => sum + feeOn(notional(BigInt(o.size), BigInt(o.price ?? "0"))), 0n);
        const waiting = [
          ...(ran < need ? ["It has not run long enough."] : []),
          ...(closed.length === 0 ? ["It has not closed a trade yet."] : []),
          ...(net < 0n ? ["It is down after fees."] : []),
          ...(d.status === "breached" ? ["It broke the program's limits."] : []),
        ];
        return { deployment: d.id, status: d.status, ran_ms: ran, closed_trades: closed.length, net_pnl: usd(net), fees: usd(fees), passed: waiting.length === 0, waiting_for: waiting };
      }),
    );
    return { needs_ms: need, passed: views.some((v) => v.passed), runs: views };
  }

  /** What stands between a playbook version and a live start (MN-EX-7). */
  async readiness(userId: string, i: z.output<typeof ReadinessInput>): Promise<Result<unknown>> {
    const row = await this.d.repo.playbooks.get(userId, i.playbook.id, i.playbook.version);
    if (row === null) return fail(notFound("playbook", "list_playbooks shows yours"));
    const program = row.stageProgram ?? i.program ?? "squire";
    const proof = await this.d.repo.playbooks.proof(userId, row.id, row.version, program);
    const forward = proof?.passed === true ? await this.forward(userId, row, proof) : null;
    const next = row.stage === "live" ? "it has been started live; list_deployments shows how it is going" : proof === null ? "run_validation" : !proof.passed ? "change the playbook, then test and validate the new version" : forward?.passed === true ? "the user can start it live in the web app" : "start_deployment on paper, and let it run";
    return ok({ playbook: `${row.id}@${String(row.version)}`, stage: row.stage, program, validation: proof === null ? null : await this.proofReply(proof), paper: forward, tradable: forward?.passed === true, next });
  }

  private connectionView(c: ConnectionRow) {
    return { id: c.id, label: c.label, mode: c.mode, tier: c.tier, key_hint: c.hint === "" ? null : `...${c.hint}`, created_at: c.createdAt };
  }

  async connections(userId: string) {
    return { ready: this.d.vault !== null, connections: (await this.d.repo.connections(userId)).map((c) => this.connectionView(c)), signup: await this.signup(userId) };
  }

  /** One account as the venue reported it, beside the lines Cognis would hold it to. */
  private reading(a: VenueAccount, at: number, rules: ProgramRules | null) {
    const f = rules === null ? null : floorsOf(a, rules, defaultPolicy(rules));
    return {
      read_at: at,
      status: a.status,
      stage: a.stage,
      daily_locked: a.dailyLocked,
      starting: usd(a.starting),
      start_of_day: usd(a.startOfDay),
      balance: usd(a.balance),
      equity: usd(a.equity),
      program: rules?.name ?? a.tier,
      floors: f === null ? null : { program_daily: usd(f.programDaily), program_drawdown: usd(f.programDrawdown), daily: usd(f.daily), drawdown: usd(f.drawdown), target: usd(f.target) },
      positions: a.positions.map((p) => ({ symbol: p.symbol, side: p.side, size: size(p.size), entry: price(p.entry), mark: price(p.mark) })),
    };
  }

  /** The venue's own numbers for one of the user's accounts, now (MN-VN-1, MN-VN-2). */
  async account(userId: string, id: string): Promise<Result<unknown>> {
    const c = await this.d.repo.connection(userId, id);
    if (c === null) return fail(notFound("connection", "GET /api/v1/venue/connections lists yours"));
    if (this.d.vault === null) return fail(appError("conflict", "venue connections are not set up on this server", { fix: "the operator sets VENUE_KEY_SECRET" }));
    const key = parseKey(await this.d.vault.open(c.sealedKey, sealedFor(userId, c.id)));
    if (key === null) return fail(appError("conflict", "the stored key could not be opened", { fix: "remove the account and connect it again" }));
    try {
      const { account, at } = await this.d.reads.get(c.id, () => this.d.venue.account(key));
      // The kept rules will do: they place the floors, and must not cost the person their reading.
      const known = await this.d.store.rules().then((r) => r.value, () => []);
      const rules = known.find((r) => r.id === c.tier) ?? (c.mode === "sandbox" ? (known.find((r) => r.id === "squire") ?? null) : null);
      if (account.id !== c.venueAccount) return fail(appError("conflict", "this key now opens a different account", { fix: "remove the account and connect it again" }));
      return ok({ ...this.connectionView(c), ...this.reading(account, at, rules) });
    } catch (e) {
      if (e instanceof VenueError && (e.status === 401 || e.status === 403)) return fail(appError("conflict", `Garuda refused the key: ${e.message}`, { fix: "make a new key there, then remove this account and connect it again" }));
      return fail(unreachable(e));
    }
  }

  /** Every connected account, read now. One that cannot be read says why and shows no numbers. */
  async accounts(userId: string) {
    const all = await this.d.repo.connections(userId);
    return Promise.all(
      all.map(async (c) => {
        const r = await this.account(userId, c.id);
        return r.ok ? r.value : { ...this.connectionView(c), error: r.error.message, fix: r.error.fix ?? null };
      }),
    );
  }

  async signup(userId: string) {
    const url = this.refUrl();
    if (url === null) return { required: false, url: null, disclosure: null, stated_at: null };
    const s = await this.d.repo.signup(userId);
    return { required: true, url, disclosure: AFFILIATE_NOTE, stated_at: s !== null && s.ref_code === this.d.refCode ? s.stated_at : null };
  }

  /** The person says they joined Garuda through our link. Recorded as said, never as checked. */
  async stateSignup(userId: string): Promise<Result<unknown>> {
    if (this.d.refCode === null) return fail(appError("conflict", "no referral link is set up here"));
    await this.d.repo.saveSignup(userId, this.d.refCode, this.d.clock.now());
    return ok(await this.signup(userId));
  }

  async connect(userId: string, i: z.output<typeof ConnectionInput>): Promise<Result<unknown>> {
    const vault = this.d.vault;
    if (vault === null) return fail(appError("conflict", "venue connections are not set up on this server", { fix: "the operator sets VENUE_KEY_SECRET" }));
    const k: VenueKey = { secret: i.key, accountId: i.account ?? null };
    try {
      const info = await this.d.venue.key(k);
      if (!info.scopes.includes("trade")) return fail(appError("invalid_input", "this key can only read", { path: "key", fix: "make a Garuda key with the trade scope" }));
      if (info.mode === "personal" && i.account === undefined) return fail(appError("invalid_input", "a personal key needs the evaluation to trade", { path: "account", fix: "send the challenge's account id, or make a key bound to one challenge" }));
      const a = await this.d.venue.account(k);
      if (a.mode === "connected" && a.stage !== "evaluation") return fail(appError("conflict", "that is not an evaluation account; Garuda's API does not trade funded accounts", { fix: "connect a challenge that is still being evaluated" }));
      const mode = a.mode === "sandbox" ? "sandbox" : "live";
      if (mode === "live") {
        const s = await this.signup(userId);
        if (s.required && s.stated_at === null) return fail(appError("conflict", "join Garuda through Cognis's link first", { path: "signup", fix: "open the link, then confirm it on the connections page" }));
      }
      const id = newId("conn", this.d.random());
      // A personal key keeps its account inside the sealed text, so the two cannot be split.
      const row: ConnectionRow = { id, userId, label: i.label, mode, tier: a.tier, venueAccount: a.id, personal: info.mode === "personal", sealedKey: await vault.seal(JSON.stringify(k), sealedFor(userId, id)), hint: i.key.slice(-4), createdAt: this.d.clock.now() };
      if (!(await this.d.repo.addConnection(row, MAX_CONNECTIONS))) return fail(appError("limit_reached", `at most ${String(MAX_CONNECTIONS)} connections`, { fix: "remove one first" }));
      return ok(this.connectionView(row));
    } catch (e) {
      if (e instanceof VenueError && (e.status === 401 || e.status === 403)) return fail(appError("invalid_input", `Garuda refused the key: ${e.message}`, { path: "key" }));
      return fail(unreachable(e));
    }
  }

  async disconnect(userId: string, id: string): Promise<Result<unknown>> {
    if ((await this.d.repo.connection(userId, id)) === null) return fail(notFound("connection", "GET /api/v1/venue/connections lists yours"));
    return (await this.d.repo.removeConnection(userId, id, this.d.clock.now())) ? ok({ removed: id }) : fail(appError("conflict", "a deployment is still running on this connection", { fix: "stop it first" }));
  }

  private async launch(userId: string, row: PlaybookRow, mode: Mode, connection: ConnectionRow | null, rules: ProgramRules, policy: Policy): Promise<Result<unknown>> {
    // The one door to a run: alone, again, in a basket, listed or live (MN-LP-2). The database checks it too.
    const early = notPassed(row);
    if (early !== null) return fail(early);
    if (mode !== "paper" && usesOf(playbookOf(row)).limit) return fail(appError("conflict", "a strategy with limit orders runs on paper only", { path: "playbook", fix: "start it on paper, or remove limit from its orders" }));
    const now = this.d.clock.now();
    const d: NewDeployment = {
      id: newId("dep", this.d.random()),
      userId,
      playbookId: row.id,
      playbookVersion: row.version,
      mode,
      connectionId: connection?.id ?? null,
      venueAccount: connection?.venueAccount ?? null,
      programJson: programJson(rules),
      policyJson: policyJson(policy),
      stateJson: encodeState(newState(mode === "paper" ? openPaper(rules.accountSize, now) : null)),
      createdAt: now,
    };
    const started = await this.d.repo.start(d, MAX_RUNNING, { at: now, kind: "started", text: `Started ${row.name} (${playbookOf(row).universe.join(", ")}) in ${mode} mode under ${rules.name} limits.` });
    if (started === "busy") return fail(appError("conflict", "a deployment is already running on that account", { fix: "stop it first" }));
    if (started === "limit") return fail(appError("limit_reached", `at most ${String(MAX_RUNNING)} deployments can run at once`, { fix: "stop one first" }));
    this.d.wake();
    return ok({ deployment: d.id, mode, playbook: `${row.id}@${String(row.version)}`, program: rules.name });
  }

  /** The program a connected account is on, sized as the account really is. */
  private async rulesFor(c: ConnectionRow): Promise<ProgramRules | null> {
    const all = await this.d.data.rules();
    return all.find((r) => r.id === c.tier) ?? (c.mode === "sandbox" ? (all.find((r) => r.id === "squire") ?? null) : null);
  }

  private async ready(userId: string, ref: { id: string; version: number | null }, connectionId: string | undefined, mode: Mode, policy: Policy | undefined, program: string | undefined) {
    const row = await this.d.repo.playbooks.get(userId, ref.id, ref.version);
    if (row === null) return fail<never>(notFound("playbook", "list_playbooks shows yours"));
    const early = notPassed(row);
    if (early !== null) return fail<never>(early);
    if (mode === "paper" && program !== undefined && program !== row.stageProgram) return fail<never>(appError("conflict", `it passed validation on ${row.stageProgram ?? "another account"}, so it runs on that one`, { path: "program", fix: "leave program out, or save a new version and validate it on the other one" }));
    const connection = connectionId === undefined ? null : await this.d.repo.connection(userId, connectionId);
    if (mode !== "paper" && connection === null) return fail<never>(notFound("connection", "connect a Garuda key in Cognis first"));
    if (mode === "paper" && connectionId !== undefined) return fail<never>(appError("invalid_input", "paper mode takes no connection", { path: "connection" }));
    if (connection !== null && connection.mode !== mode) return fail<never>(appError("conflict", `that connection is a ${connection.mode} account`, { path: "connection" }));
    try {
      const listed = await this.d.data.markets();
      const missing = playbookOf(row).universe.find((s) => !listed.some((m) => m.symbol === s));
      if (missing !== undefined) return fail<never>(notFound(`market ${missing} at Garuda`, "GET /api/v1/venue/markets lists what it trades"));
      const rules = connection === null ? (await this.d.data.rules()).find((r) => r.id === row.stageProgram) : await this.rulesFor(connection);
      if (rules === undefined || rules === null) return fail<never>(notFound("program", "list_programs shows the ids"));
      // Left out, the guardrails are the ones this version last passed validation with.
      const proof = await this.d.repo.playbooks.proof(userId, row.id, row.version, rules.id);
      const p = this.policy(policy ?? (proof?.passed === true ? PolicyInput.parse(JSON.parse(proof.policyJson)) : undefined), rules);
      return p.ok ? ok({ row, connection, rules, policy: p.value }) : p;
    } catch (e) {
      return fail<never>(unreachable(e));
    }
  }

  async start(userId: string, i: z.output<typeof StartDeploymentInput>): Promise<Result<unknown>> {
    const r = await this.ready(userId, i.playbook, i.connection, i.mode, i.policy, i.program);
    return r.ok ? this.launch(userId, r.value.row, i.mode, r.value.connection, r.value.rules, r.value.policy) : r;
  }

  /** The same strategy version, account, limits and guardrails in a new run (MN-LC-1, MN-LC-2). */
  async restart(userId: string, id: string): Promise<Result<unknown>> {
    const d = await this.d.repo.deployment(userId, id);
    if (d === null) return fail(notFound("deployment", "list_deployments shows yours"));
    if (d.mode === "live") return fail(appError("conflict", "a live run can only be started by the user, in the web app", { path: "deployment" }));
    if (d.endedAt === null) return fail(appError("conflict", "it has not ended yet", { path: "deployment", fix: "stop_deployment, wait until it has closed its trade, then run it again" }));
    const again = await this.start(userId, { playbook: { id: d.playbookId, version: d.playbookVersion }, mode: d.mode, program: d.mode === "paper" ? programOf(d).id : undefined, connection: d.connectionId ?? undefined, policy: PolicyInput.parse(JSON.parse(d.policyJson)) });
    return again.ok ? ok({ ...StartedReply.parse(again.value), again_from: id }) : again;
  }

  /** MN-EX-7. Reached only from the web app's own route, never from the tool table. */
  async startLive(userId: string, i: z.output<typeof StartLiveInput>): Promise<Result<unknown>> {
    if (i.confirm !== LIVE_CONFIRMATION) return fail(appError("invalid_input", `type ${LIVE_CONFIRMATION} to confirm`, { path: "confirm" }));
    const r = await this.ready(userId, i.playbook, i.connection, "live", i.policy, undefined);
    if (!r.ok) return r;
    const { row, connection, rules, policy } = r.value;
    const proof = await this.d.repo.playbooks.proof(userId, row.id, row.version, rules.id);
    if (proof?.passed !== true) return fail(appError("conflict", `it passed validation on ${row.stageProgram ?? "another account"}, and this account is ${rules.name}`, { path: "connection", fix: "connect an account of that kind, or save a new version and validate it on this one" }));
    if (proof.policyJson !== policyJson(policy)) return fail(appError("conflict", "these are not the guardrails it was validated with", { path: "policy", fix: "leave policy out to use the validated ones" }));
    if (!(await this.forward(userId, row, proof)).passed) return fail(appError("conflict", "it has not finished a forward paper run since it was validated", { path: "playbook", fix: "start it on paper; get_readiness shows what is left" }));
    if (connection === null || this.d.vault === null) return fail(notFound("connection", "connect a Garuda key first"));
    const opened = await this.d.vault.open(connection.sealedKey, sealedFor(userId, connection.id));
    const key = parseKey(opened);
    if (key === null) return fail(appError("conflict", "the stored key could not be opened", { fix: "remove the connection and add it again" }));
    try {
      const a = await this.d.venue.account(key);
      if (a.id !== connection.venueAccount || a.mode !== "connected" || a.stage !== "evaluation" || a.status !== "active") return fail(appError("conflict", "Garuda does not report this as an active evaluation", { path: "connection" }));
      if (a.positions.length > 0) return fail(appError("conflict", "the account already has an open position", { path: "connection", fix: "close it at Garuda, then start" }));
    } catch (e) {
      return fail(unreachable(e));
    }
    return this.launch(userId, row, "live", connection, rules, policy);
  }

  private deploymentView(d: DeploymentRow, playbook: PlaybookRow | null, state: ExecState) {
    const s = state.seen;
    const { rules, starting, equity } = figuresOf(d, state);
    const startOfDay = s?.startOfDay ?? starting;
    const policy = policyOf(d);
    const f = floorsOf({ starting, startOfDay }, rules, policy);
    const t = state.memory.open;
    const run = playbook === null ? null : playbookOf(playbook);
    return {
      id: d.id,
      mode: d.mode,
      label: d.mode === "live" ? "Live evaluation" : "Simulated",
      status: d.status,
      status_reason: d.statusReason,
      playbook: `${d.playbookId}@${String(d.playbookVersion)}`,
      name: playbook?.name ?? d.playbookId,
      symbol: t?.symbol ?? playbook?.symbol ?? "",
      universe: run?.universe ?? [],
      timeframe: run?.timeframe ?? null,
      /** False: someone else's, run through access to it. Its rules stay theirs. */
      own: playbook?.userId === d.userId,
      program: rules.name,
      policy,
      created_at: d.createdAt,
      ended_at: d.endedAt,
      starting: usd(starting),
      equity: usd(equity),
      balance: usd(s?.balance ?? starting),
      start_of_day: usd(startOfDay),
      floors: { program_daily: usd(f.programDaily), program_drawdown: usd(f.programDrawdown), daily: usd(f.daily), drawdown: usd(f.drawdown), target: usd(f.target) },
      last: s === null ? null : { at: s.at, price: price(s.price), why: s.why },
      position: t === null ? null : { symbol: t.symbol ?? playbook?.symbol ?? "", side: t.side, size: size(t.size), entry: price(t.entry), stop: price(t.stop), take: t.take === null ? null : price(t.take) },
      trades_today: state.memory.tradesToday,
      trading_days: state.memory.days.length,
      min_trading_days: rules.minTradingDays,
    };
  }

  async deployments(userId: string) {
    const rows = await this.d.repo.deployments(userId, 50);
    return Promise.all(rows.map(async (d) => this.deploymentView(d, await this.d.repo.playbooks.runnable(userId, d.playbookId, d.playbookVersion, d.mode), decodeState(d.stateJson))));
  }

  /** Each deployment's recorded starting and equity in micro-USDC, for the portfolio. No venue call. */
  async deploymentFigures(userId: string): Promise<DeploymentFigure[]> {
    const rows = await this.d.repo.deployments(userId, 50);
    return Promise.all(
      rows.map(async (d): Promise<DeploymentFigure> => {
        const playbook = await this.d.repo.playbooks.runnable(userId, d.playbookId, d.playbookVersion, d.mode);
        const state = decodeState(d.stateJson);
        const { starting, equity } = figuresOf(d, state);
        return { id: d.id, name: playbook?.name ?? d.playbookId, mode: d.mode, status: d.status, createdAt: d.createdAt, symbol: state.memory.open?.symbol ?? playbook?.symbol ?? "", market: playbook?.symbol ?? "", own: playbook?.userId === userId, starting, equity };
      }),
    );
  }

  async deployment(userId: string, id: string): Promise<Result<unknown>> {
    const d = await this.d.repo.deployment(userId, id);
    if (d === null) return fail(notFound("deployment", "list_deployments shows yours"));
    const [playbook, orders, events, points] = await Promise.all([this.d.repo.playbooks.runnable(userId, d.playbookId, d.playbookVersion, d.mode), this.d.repo.orders(id, SCORED_ORDERS), this.d.repo.events(id, 100), this.d.repo.points(id, 1_000)]);
    const state = decodeState(d.stateJson);
    const { looks } = state.memory;
    return ok({
      ...this.deploymentView(d, playbook, state),
      /** What each market's signals said at its last closed bar. Empty in a trade, and for someone else's file (MN-WF-2). */
      waiting: state.memory.open !== null || d.endedAt !== null || playbook === null || playbook.userId !== d.userId ? [] : playbookOf(playbook).universe.flatMap((symbol) => (looks[symbol] === undefined ? [] : [{ symbol, bar: looks[symbol].bar, signals: looks[symbol].checks }])),
      sizing: await this.sizing(d, playbook, state, orders),
      orders: orders.slice(0, 100).map(orderView),
      events,
      points: points.map((p) => ({ at: p.at, equity: usd(BigInt(p.equity)), start_of_day: usd(BigInt(p.startOfDay)) })),
    });
  }

  /** Stops new trades at once; the executor then closes what this deployment opened. */
  async stop(userId: string, id: string): Promise<Result<unknown>> {
    const stopped = await this.d.repo.requestStop(userId, id);
    const d = await this.d.repo.deployment(userId, id);
    if (d === null) return fail(notFound("deployment", "list_deployments shows yours"));
    if (stopped) this.d.wake();
    return ok({ deployment: id, status: d.status, note: d.status === "stopping" ? "No new trades from now. Any open trade is being closed." : (d.statusReason ?? "It is not running.") });
  }
}

const KeyJson = z.object({ secret: z.string().min(1), accountId: z.string().nullable() });
export function parseKey(opened: string | null): VenueKey | null {
  if (opened === null) return null;
  const r = KeyJson.safeParse(JSON.parse(opened));
  return r.success ? r.data : null;
}
