import { z } from "zod";
import { runBacktest, timeline, type BacktestResult } from "../core/backtest.js";
import { fillIn, isMarketScenario, MARKET_PRESETS, marketScenarioSchema, parseMarketScenario, place, tradeToMeet, replayOf, shaken, silentIn, type MarketEvent, type MarketScenario, type Placed } from "../core/market-scenario.js";
import { BAR_MS, marketsOf, readsOf, untested, usesOf, type Playbook } from "../core/playbook.js";
import { tally } from "../core/step-log.js";
import type { LogStep } from "../model/steps.js";
import { appError, fail, ok, type AppError, type Result } from "../model/errors.js";
import { versionedRef } from "../model/ids.js";
import { fromFixed, PRICE_SCALE } from "../model/fixed.js";
import type { CatalogService } from "./catalog.js";
import { BacktestPlaybookInput, resultView, usd, type Bench, type ExecutionService } from "./execution.js";

// What-if runs of a strategy file (SPEC.md "Market scenarios"): the same bars twice, once as they
// were and once with the scenario in them. Nothing here is saved or counts as proof (MN-MS-5).

const Which = z.union([z.string().max(60), z.looseObject({})]);
export const RunScenarioInput = z.strictObject({ ...BacktestPlaybookInput.shape, scenario: Which, steps: z.number().int().min(0).max(300).default(60) });
const SavedRef = versionedRef("play");
export const CompareInput = z.strictObject({ playbooks: z.array(SavedRef).min(1).max(4), scenarios: z.array(Which).min(1).max(4), program: z.string().min(1).max(40).default("squire") });

const ALL_POINTS = 10_000;

/** One event in a few words. */
export function eventWords(e: MarketEvent): string {
  const pct = (v: number): string => `${v > 0 ? "+" : ""}${String(v)}%`;
  const over = (n: number): string => `${String(n)} bar${n === 1 ? "" : "s"}`;
  switch (e.type) {
    case "move":
      return `${pct(e.pct)} in ${over(e.bars)}${e.back_pct === 0 ? "" : `, ${String(e.back_pct)}% of it back in ${String(e.back_bars)}`}`;
    case "gap":
      return `Gap of ${pct(e.pct)}`;
    case "wick":
      return `${pct(e.pct)} wick`;
    case "swings":
      return e.times === 0 ? `No movement for ${over(e.bars)}` : `Swings ${String(e.times)}x for ${over(e.bars)}`;
    case "costs":
      return `Fills ${String(e.bps / 100)}% worse for ${over(e.bars)}`;
    case "thin_book":
      return `Thin order book for ${over(e.bars)}`;
    case "silence":
      return `No prices for ${over(e.bars)}`;
  }
}

interface Played {
  readonly calm: BacktestResult;
  readonly result: BacktestResult;
  readonly placed: readonly Placed[];
  readonly markets: Bench["markets"];
  readonly before: Bench["markets"];
  readonly from: number;
  readonly steps: readonly (LogStep & { readonly at: number })[];
}

export function play(b: Bench, s: MarketScenario): Played {
  const { playbook, rules, policy } = b;
  const { markets: before, from } = replayOf(b.markets, s, playbook.timeframe);
  const base = { playbook, rules, policy, from, points: ALL_POINTS };
  const steps: (LogStep & { at: number })[] = [];
  const keep = (at: number, step: LogStep): void => void steps.push({ ...step, at });
  const calm = runBacktest({ ...base, markets: before });
  const times = timeline(before).filter((t) => t >= from);
  const placed = place(s.events, times, tradeToMeet(s.events, calm.trades, times), BAR_MS[playbook.timeframe]);
  const markets = before.map((m) => ({ ...m, candles: shaken(m.symbol, m.candles, placed) }));
  const result = runBacktest({ ...base, markets, fill: fillIn(placed), silent: silentIn(placed), log: keep });
  return { calm, result, placed, markets, before, from, steps };
}

/** Whether it came through without its account being closed or its own stop ending it, and why not. */
function verdict(p: Played): { held_up: boolean; why: string } {
  const end = p.steps.find((s) => s.kind === "limit" && (s.name === "breached" || s.name === "stopped"));
  if (p.result.verdict === "breached") return { held_up: false, why: end?.text ?? "It broke the account's loss limit." };
  if (end !== undefined) return { held_up: false, why: end.text };
  if (p.result.trades.length === 0) return { held_up: true, why: "It never traded, so nothing was tested." };
  const paused = p.steps.filter((s) => s.kind === "limit" && s.name === "paused").length;
  return { held_up: true, why: paused === 0 ? "It stayed inside every limit." : `Your daily limit stopped it ${paused === 1 ? "once" : `${String(paused)} times`}, and the account was safe.` };
}
const equityAt = (r: BacktestResult, at: number, start: bigint): bigint => {
  let equity = start;
  for (const c of r.curve) {
    if (c.at > at) break;
    equity = c.equity;
  }
  return equity;
};

type Held = Pick<BacktestResult["trades"][number], "symbol" | "openedAt" | "closedAt">;
const heldAt = <T extends Held>(trades: readonly T[], at: number): T | undefined => trades.find((t) => t.openedAt <= at && t.closedAt >= at);
/** The market a result's chart opens on: the one the first event met, or else the one traded most. */
export function marketToShow(placed: readonly { readonly at: number | null }[], trades: readonly Held[], universe: readonly string[]): string | undefined {
  const met = placed.flatMap(({ at }) => (at === null ? [] : [heldAt(trades, at)?.symbol])).find((x) => x !== undefined);
  const traded = (x: string): number => trades.filter((t) => t.symbol === x).length;
  return met ?? [...universe].sort((x, y) => traded(y) - traded(x))[0];
}

/** Why simulated prices cannot be played on this file, or null: they come with no volume (MN-WL-1), and a market it reads needs prices too. */
function unplayable(p: Playbook, s: MarketScenario): AppError | null {
  if (s.prices.length === 0) return null;
  if (usesOf(p).volume) return appError("invalid_input", "this file reads volume, and simulated prices have none", { path: "scenario", fix: "use a scenario made of events: moves, gaps, wicks and the rest keep the real volume" });
  const without = readsOf(p).find((x) => !s.prices.some((q) => q.symbol === x));
  return without === undefined ? null : appError("invalid_input", `this file also reads ${without}, which has no prices in this scenario`, { path: "scenario.prices", fix: `add prices for ${without}` });
}

export class ScenarioService {
  constructor(
    private readonly execution: Pick<ExecutionService, "bench">,
    private readonly catalog: Pick<CatalogService, "getMarketScenario" | "listScenarios" | "presets">,
  ) {}

  schema = (): Result<unknown> =>
    ok({
      for_strategy_files: { play_with: "run_scenario, or compare_playbooks for several at once", schema: marketScenarioSchema(), ready_made: Object.entries(MARKET_PRESETS).map(([id, scenario]) => ({ id, scenario })) },
      from_the_market: [
        "Order book: call get_order_book, put its `near` into a thin_book event as it is, and set left_pct to say how much of it is still there.",
        "Prices: call get_candles and send bars like them in `prices`, changed however you like. They carry on from the last real bar.",
        "News: turn what you read into a move, a gap or wilder swings, and start it with after_first_trade so it lands while a trade is open.",
      ],
      for_recorded_pools: "shocks (liquidity_drain, price_wick, rug_pull, fake_volume, stale_feed) on a pool of a tape: see get_guide. Played with start_run.",
    });

  async list(userId: string): Promise<Result<unknown>> {
    const saved = await this.catalog.listScenarios(userId);
    return ok({
      market: Object.entries(MARKET_PRESETS).map(([id, s]) => ({ id, name: s.name, about: s.about, events: s.events.map(eventWords), spec: s })),
      saved: saved.map(({ spec, ...s }) => {
        const r = s.kind === "market" ? parseMarketScenario(spec) : null;
        return { ...s, about: r?.ok === true ? r.scenario.about : "", events: r?.ok === true ? r.scenario.events.map(eventWords) : [], ...(s.kind === "market" ? { spec } : {}) };
      }),
      presets: this.catalog.presets(),
      holdout: "hidden shocks for recorded pools; start_run with scenario \"holdout\" and no seed",
    });
  }

  private async find(userId: string, which: z.output<typeof Which>): Promise<Result<{ id: string | null; scenario: MarketScenario }>> {
    if (typeof which !== "string") {
      const r = isMarketScenario(which) ? parseMarketScenario(which) : { ok: false as const, issues: [{ path: "events", message: "give it events, or prices of your own" }] };
      return r.ok ? ok({ id: null, scenario: r.scenario }) : fail(appError("invalid_input", r.issues[0]?.message ?? "invalid scenario", { path: `scenario.${r.issues[0]?.path ?? ""}`, fix: "get_scenario_schema shows every event with examples" }));
    }
    const ready = Object.hasOwn(MARKET_PRESETS, which) ? MARKET_PRESETS[which] : undefined;
    if (ready !== undefined) return ok({ id: which, scenario: ready });
    const ref = versionedRef("scn").safeParse(which);
    if (!ref.success) return fail(appError("not_found", `no scenario ${which}`, { path: "scenario", fix: `one of ${Object.keys(MARKET_PRESETS).join(", ")}, or a scn_ id from list_scenarios` }));
    const saved = await this.catalog.getMarketScenario(userId, ref.data);
    return saved.ok ? ok({ id: which, scenario: saved.value }) : saved;
  }

  async run(userId: string, { scenario: which, steps, ...i }: z.output<typeof RunScenarioInput>): Promise<Result<unknown>> {
    const s = await this.find(userId, which);
    if (!s.ok) return s;
    const b = await this.execution.bench(userId, i);
    if (!b.ok) return b;
    const { playbook, rules } = b.value;
    const all = marketsOf(playbook);
    const stranger = s.value.scenario.prices.find((p) => !all.includes(p.symbol)) ?? s.value.scenario.events.flatMap((e) => e.symbols ?? []).filter((x) => !all.includes(x)).map((symbol) => ({ symbol }))[0];
    if (stranger !== undefined) return fail(appError("invalid_input", `this strategy does not trade ${stranger.symbol}`, { path: "scenario", fix: `use ${all.join(", ")}, or leave the markets out` }));
    const cannot = unplayable(playbook, s.value.scenario);
    if (cannot !== null) return fail(cannot);
    const p = play(b.value, s.value.scenario);
    const start = rules.accountSize;
    const shownOf = marketToShow(p.placed, p.result.trades, playbook.universe) ?? playbook.symbol;
    const shown = p.markets.find((m) => m.symbol === shownOf)?.candles.filter((c) => c.time >= p.from) ?? [];
    const was = p.before.find((m) => m.symbol === shownOf)?.candles.filter((c) => c.time >= p.from) ?? [];
    const n = (v: bigint): number => fromFixed(v, PRICE_SCALE);
    return ok({
      label: "Simulated",
      ...untested(playbook),
      scenario: { id: s.value.id, name: s.value.scenario.name, about: s.value.scenario.about },
      playbook: b.value.ref,
      name: playbook.name,
      timeframe: playbook.timeframe,
      program: rules.name,
      ...verdict(p),
      calm: resultView(p.calm, rules, false),
      result: { ...resultView(p.result, rules, false), recent_trades: resultView(p.result, rules, true).recent_trades },
      equity: p.result.curve.map((c) => ({ at: c.at, equity: usd(c.equity), calm: usd(equityAt(p.calm, c.at, start)) })),
      events: p.placed.map(({ event, at, until }) => {
        if (at === null || until === null) return { type: event.type, text: eventWords(event), at: null, until: null, in_trade: null, cost_usd: null };
        const held = heldAt(p.result.trades, at);
        const change = (r: BacktestResult): bigint => equityAt(r, until, start) - equityAt(r, at, start);
        return { type: event.type, text: eventWords(event), at, until, in_trade: held === undefined ? null : `${held.side} ${held.symbol}`, cost_usd: usd(change(p.result) - change(p.calm)) };
      }),
      chart: { symbol: shownOf, columns: ["time", "open", "high", "low", "close"], candles: shown.map((c) => [c.time, n(c.open), n(c.high), n(c.low), n(c.close)]), calm: was.map((c) => n(c.close)) },
      steps: steps === 0 ? [] : p.steps.slice(-steps),
      signals: tally(p.steps),
      note: "A what-if on bars before the sealed part. It is not a test result and unlocks nothing: run_validation does that.",
    });
  }

  /** Several strategies over several scenarios, one row each. */
  async compare(userId: string, i: z.output<typeof CompareInput>): Promise<Result<unknown>> {
    const scenarios = [];
    for (const w of i.scenarios) {
      const s = await this.find(userId, w);
      if (!s.ok) return s;
      scenarios.push(s.value);
    }
    const rows = [];
    for (const playbook of i.playbooks) {
      const b = await this.execution.bench(userId, { playbook, program: i.program });
      if (!b.ok) return b;
      const cannot = scenarios.map(({ scenario }) => unplayable(b.value.playbook, scenario)).find((x) => x !== null);
      if (cannot !== undefined) return fail(cannot);
      rows.push({
        playbook: b.value.ref,
        name: b.value.playbook.name,
        ...untested(b.value.playbook),
        cells: scenarios.map(({ id, scenario }) => {
          const p = play(b.value, scenario);
          const v = resultView(p.result, b.value.rules, false);
          return { scenario: id ?? scenario.name, ...verdict(p), net_pnl: v.net_pnl, calm_pnl: usd(p.calm.netPnl), trades: v.trades, worst_drawdown_bps: v.worst_drawdown_bps };
        }),
      });
    }
    return ok({ label: "Simulated", program: i.program, scenarios: scenarios.map(({ id, scenario }) => ({ id, name: scenario.name, about: scenario.about })), rows, note: "The same bars and the same rules for every strategy. A what-if, not a test result." });
  }
}
