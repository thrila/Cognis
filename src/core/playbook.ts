import { z } from "zod";
import { compareFractions, fractionFromNumber, type Fraction } from "../model/decimal.js";
import { PRICE_SCALE, ratio } from "../model/fixed.js";
import { BAR_MS, TIMEFRAMES, type Candle, type Timeframe } from "../model/venue.js";
import { EXAMPLES } from "./library.js";
import { MAX_SOURCE } from "./script/lexer.js";
import type { Facts, Limit } from "./script/values.js";
import { MAX_UNIVERSE, readScript, type Check, type Reading, type Script } from "./script/script.js";
import { indexAt, tapeOf, type Others, type Tape } from "./script/tape.js";
import { formatPath } from "./strategy.js";

export { BAR_MS, TIMEFRAMES, type Candle, type Others, type Timeframe };

// Playbooks: a strategy file with its values (SPEC.md "Strategy files"), or the older form, rules
// for one market as data (SPEC.md "Execution"). Both are read once, then asked the same two
// questions at each closed bar (MN-EX-4): what to open, and whether to leave. Never run as code.

export const PLAYBOOK_METRICS = ["price", "change_pct", "rsi", "vs_sma_pct", "vs_high_pct", "vs_low_pct"] as const;
export type PlaybookMetric = (typeof PLAYBOOK_METRICS)[number];
const OPS = [">", "<", ">=", "<="] as const;
export const MAX_LOOKBACK = 200;

const MarketSymbol = z.string().regex(/^[A-Z0-9]{2,20}$/, "a market symbol in capitals, e.g. SOL or EURUSD");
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
  symbol: MarketSymbol,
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

/** What both kinds have. `symbol` is the first market of the universe. */
interface Common {
  readonly name: string;
  readonly symbol: string;
  readonly universe: readonly string[];
  readonly timeframe: Timeframe;
  readonly riskBps: number;
  /** Leverage in hundredths: 3x is 300. */
  readonly leverageX100: number;
  readonly cooldownBars: number;
  /** Bars it reads up to and including the one it judges. */
  readonly lookback: number;
}
export interface ScriptPlaybook extends Common {
  readonly kind: "script";
  readonly script: Script;
}
export interface RulesPlaybook extends Common {
  readonly kind: "rules";
  readonly side: "long" | "short";
  readonly entry: { readonly mode: "all" | "any"; readonly rules: readonly CompiledRule[] };
  readonly stopBps: number;
  readonly takeBps: number | null;
  readonly maxHoldBars: number | null;
  readonly exitRules: readonly CompiledRule[];
}
export type Playbook = RulesPlaybook | ScriptPlaybook;

/** A trade a playbook asks for: everything about it but its size. */
export interface Plan {
  readonly symbol: string;
  readonly side: "long" | "short";
  readonly stopBps: number;
  readonly takeBps: number | null;
  readonly holdBars: number | null;
  readonly trailBps: number | null;
  /** Percent of the playbook's risk to take. */
  readonly sizePct: number;
  /** Rest an order for these bars instead of a market order (SPEC.md "Limit entries and the order-book check"). */
  readonly limit?: Limit;
  /** How far the order book must lean towards the trade. */
  readonly book?: number;
  readonly facts?: Facts;
}
export const usesOf = (p: Playbook): Script["uses"] => (p.kind === "script" ? p.script.uses : { limit: false, book: false, facts: false, volume: false });
/** Other markets a file reads that it does not trade. */
export const readsOf = (p: Playbook): readonly string[] => (p.kind === "script" ? p.script.markets.filter((s) => !p.universe.includes(s)) : []);
/** Every other market a file names, the ones it also trades among them. */
export const besideOf = (p: Playbook): readonly string[] => (p.kind === "script" ? p.script.markets : []);
/** Every market whose bars it needs: the ones it trades, then the ones it only reads. */
export const marketsOf = (p: Playbook): string[] => [...p.universe, ...readsOf(p)];
/** Said with every test of a file that asks for something no history holds (MN-LO-6, MN-WL-2). */
export const untested = (p: Playbook): { readonly not_tested?: string } => {
  const { book, facts } = usesOf(p);
  if (!book && !facts) return {};
  const what = [...(book ? ["order-book check"] : []), ...(facts ? ["live limits (spread, depth, funding, open interest)"] : [])].join(" and the ");
  return { not_tested: `The ${what} ${facts ? "were" : "was"} not part of this test, because no ${facts ? "history of them" : "book history"} exists. On paper and live ${facts ? "they" : "it"} can only refuse trades this test took.` };
};

export interface PlaybookIssue {
  readonly path: string;
  readonly message: string;
  /** Where in a strategy file. */
  readonly line?: number;
  readonly column?: number;
}
export type PlaybookResult<P extends Playbook = Playbook> = { ok: true; playbook: P } | { ok: false; issues: PlaybookIssue[]; example: unknown };

/** A strategy file, with the values and the universe to use it with. */
export const FileInput = z.strictObject({
  source: z.string().min(1).max(MAX_SOURCE),
  params: z.record(z.string().max(60), z.union([z.number(), z.boolean()])).optional(),
  universe: z.array(MarketSymbol).min(1).max(MAX_UNIVERSE).optional(),
});
export type FileInput = z.output<typeof FileInput>;
export const isFile = (input: unknown): boolean => typeof input === "object" && input !== null && "source" in input;
export const EXAMPLE_FILE = { source: EXAMPLES[0]?.source ?? "" };

const DEFAULT_BARS = 14;

/** Either kind. */
export const parsePlaybook = (input: unknown): PlaybookResult => (isFile(input) ? parseFile(input) : parseRules(input));

const bps = (v: number): number => Math.round(v * 100);
export function parseFile(input: unknown): PlaybookResult<ScriptPlaybook> {
  const parsed = FileInput.safeParse(input);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map((i) => ({ path: formatPath(i.path), message: i.message })), example: EXAMPLE_FILE };
  const r = readScript(parsed.data.source, parsed.data);
  if (!r.ok) return { ok: false, issues: [{ path: "source", ...r.issue }], example: EXAMPLE_FILE };
  const { script } = r;
  return {
    ok: true,
    playbook: { kind: "script", script, name: script.name, symbol: script.universe[0] ?? "", universe: script.universe, timeframe: script.timeframe, riskBps: bps(script.riskPct), leverageX100: bps(script.leverage), cooldownBars: script.cooldown, lookback: script.need + 1 },
  };
}

export function parseRules(input: unknown): PlaybookResult<RulesPlaybook> {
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
  const playbook: RulesPlaybook = {
    kind: "rules",
    name: raw.name,
    symbol: raw.symbol,
    universe: [raw.symbol],
    lookback: MAX_LOOKBACK + 2,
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

const entrySignal = (p: RulesPlaybook, candles: readonly Candle[], index: number): boolean =>
  p.entry.mode === "all" ? p.entry.rules.every((r) => holds(r, candles, index)) : p.entry.rules.some((r) => holds(r, candles, index));

const exitSignal = (p: RulesPlaybook, candles: readonly Candle[], index: number): boolean => p.exitRules.some((r) => holds(r, candles, index));

export const planOf = (p: RulesPlaybook): Plan => ({ symbol: p.symbol, side: p.side, stopBps: p.stopBps, takeBps: p.takeBps, holdBars: p.maxHoldBars, trailBps: null, sizePct: 100 });

/** What a file saw and said on a bar, whatever it then asked for. */
export type Heard = Pick<Reading, "signals" | "notes">;
const SILENT: Heard = { signals: [], notes: [] };
export type Entry = Heard & ({ readonly plan: Plan; readonly score: number; readonly because: readonly string[] } | { readonly plan: null; readonly why: string | null; readonly flat?: true });
/** The bars as a file reads them. Only a file that reads other markets is given them, so the rest share one tape. */
export const tapeFor = (p: ScriptPlaybook, candles: readonly Candle[], others: Others | undefined): Tape => (p.script.markets.length === 0 ? tapeOf(candles) : tapeOf(candles, others));

/** The first market a file reads whose bar for `time` has not come, or null when all are there. */
export const awaited = (p: Playbook, time: number, others: Others | undefined): string | null =>
  p.kind === "rules" ? null : (p.script.markets.find((s) => indexAt(others?.get(s) ?? [], time) < 0) ?? null);

/** What to open on `symbol` once candles[index] has closed. */
export function entryAt(p: Playbook, symbol: string, candles: readonly Candle[], index: number, others?: Others): Entry {
  if (p.kind === "rules") return entrySignal(p, candles, index) ? { ...SILENT, plan: planOf(p), score: 0, because: [] } : { ...SILENT, plan: null, why: null };
  const { act, signals, notes } = p.script.read(tapeFor(p, candles, others), index, symbol, null);
  if (act.kind !== "go") return { signals, notes, plan: null, why: act.kind === "none" ? act.why : null, ...(act.kind === "flat" ? { flat: true } : {}) };
  const { score, because, ...ask } = act.ask;
  return { signals, notes, plan: { symbol, ...ask }, score, because };
}

/** How each signal stands once candles[index] has closed, with no trade open. Decides nothing (MN-WF-1). */
export const checksAt = (p: Playbook, symbol: string, candles: readonly Candle[], index: number, others?: Others): readonly Check[] => (p.kind === "rules" ? [] : p.script.checks(tapeFor(p, candles, others), index, symbol));

/** Whether the open trade should end now. Asking for the other side ends it too. */
export function exitAt(p: Playbook, symbol: string, candles: readonly Candle[], index: number, open: { readonly side: "long" | "short"; readonly entry: bigint; readonly bar: number }, others?: Others): Heard & { readonly leave: boolean } {
  if (p.kind === "rules") return { ...SILENT, leave: exitSignal(p, candles, index) };
  const now = candles[index];
  if (now === undefined || open.entry <= 0n) return { ...SILENT, leave: false };
  const moved = (Number(now.close) / Number(open.entry) - 1) * 100;
  const { act, signals, notes } = p.script.read(tapeFor(p, candles, others), index, symbol, { side: open.side, bars: Math.round((now.time - open.bar) / BAR_MS[p.timeframe]), profit: open.side === "long" ? moved : -moved });
  return { signals, notes, leave: act.kind === "flat" || (act.kind === "go" && act.ask.side !== open.side) };
}
