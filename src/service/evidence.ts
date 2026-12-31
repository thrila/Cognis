import { z } from "zod";
import { runBacktest, unknownVolume, type Market } from "../core/backtest.js";
import { policyIssues } from "../core/guardrails.js";
import { axisWithin, judge, MIN_TESTS, MOST_AXES, MOST_TESTS, PART_TESTS, planOf } from "../core/optimise.js";
import { parseFile, marketsOf, parsePlaybook, untested, usesOf } from "../core/playbook.js";
import { BacktestRecord, csvOf, ENGINE, MAX_RECORD_BARS, resultOf } from "../core/record.js";
import { canonicalJson } from "../core/report.js";
import { edgeOf, rMultiples } from "../core/sizing.js";
import { coverage, luckBar, MIN_RANKED_TRADES, tOf, type Axis } from "../core/sweep.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { usd } from "../model/fixed.js";
import { BAR_MS } from "../model/venue.js";
import { sha256Hex } from "../platform/hash.js";
import { BacktestPlaybookInput, curveOf, round, type ExecutionService } from "./execution.js";
import type { MarketStore } from "./market-store.js";

// Trying many versions without fooling oneself, and running a recorded backtest again
// (SPEC.md "Optimisation" and "Backtests anyone can check").

export const OptimiseInput = BacktestPlaybookInput.omit({ record: true }).extend({
  /** Left out: the file's first three numbers, each over its whole range. */
  over: z
    .array(z.strictObject({ name: z.string().max(60), min: z.number().optional(), max: z.number().optional() }))
    .min(1)
    .max(MOST_AXES)
    .refine((o) => new Set(o.map((x) => x.name)).size === o.length, "name each variable once")
    .optional(),
  tests: z.number().int().min(MIN_TESTS).max(MOST_TESTS).default(72),
  part: z.number().int().min(0).max(MOST_TESTS / PART_TESTS - 1).default(0),
  min_trades: z.number().int().min(MIN_RANKED_TRADES).max(200).default(20),
});
export const CheckRecordInput = z.strictObject({ record: BacktestRecord });

export class EvidenceService {
  constructor(
    private readonly execution: Pick<ExecutionService, "bench" | "sealAt" | "closedTo">,
    private readonly store: Pick<MarketStore, "range">,
  ) {}

  /** One part of an optimisation. Together the parts are every test of its plan, once (MN-OP-1). */
  async optimise(userId: string, i: z.output<typeof OptimiseInput>): Promise<Result<unknown>> {
    const { over, tests, part, min_trades, ...what } = i;
    const b = await this.execution.bench(userId, what);
    if (!b.ok) return b;
    const closed = await this.execution.closedTo(userId, what.playbook, b.value.input);
    if (closed !== null) return fail(closed);
    const { playbook, file, rules, policy, markets, from } = b.value;
    if (playbook.kind !== "script" || file === null) return fail(appError("invalid_input", "only a strategy file has variables to optimise", { path: "over", fix: "get_playbook shows an older one as a file" }));
    const ranged = playbook.script.params.filter((p) => p.range !== null);
    const names = `its variables with a range: ${ranged.map((q) => q.name).join(", ") || "none"}`;
    const chosen = over ?? ranged.slice(0, 3).map((p) => ({ name: p.name, min: undefined, max: undefined }));
    if (chosen.length === 0) return fail(appError("invalid_input", "the file has no variables with a range to optimise", { path: "draft.source", fix: "add one at the top, as in length = param(14, min=2, max=50)" }));
    const axes: Axis[] = [];
    const own: number[] = [];
    for (const c of chosen) {
      const p = ranged.find((q) => q.name === c.name);
      const axis = p === undefined ? null : axisWithin(p, c.min, c.max);
      if (p === undefined || axis === null) return fail(appError("invalid_input", p === undefined ? `the file has no number called ${c.name}` : `${c.name} has no values between those bounds`, { path: "over", fix: p?.range == null ? names : `it goes from ${String(p.range.min)} to ${String(p.range.max)}` }));
      axes.push(axis);
      own.push(Number(p.value));
    }
    const plan = planOf(axes, own, tests);
    const parts = Math.ceil(plan.length / PART_TESTS);
    const mine = plan.slice(part * PART_TESTS, (part + 1) * PART_TESTS);
    if (mine.length === 0) return fail(appError("invalid_input", `this optimisation has ${String(parts)} parts`, { path: "part", fix: "count them from 0" }));
    const refused: string[] = [];
    const views = mine.flatMap((values, k) => {
      const read = parseFile({ ...file, params: { ...file.params, ...Object.fromEntries(axes.map((a, n) => [a.name, values[n] ?? NaN])) } });
      // Some values make no sense together, such as a stop the language refuses.
      if (!read.ok) {
        refused.push(read.issues[0]?.message ?? "these values do not fit the file");
        return [];
      }
      const r = runBacktest({ playbook: read.playbook, rules, policy, markets, from });
      const e = edgeOf(rMultiples(r.trades));
      const judged = judge(r.trades, r.from, r.to, min_trades);
      const n = part * PART_TESTS + k;
      return [{ n, values, own: n === 0, net_pnl: usd(r.netPnl), trades: e.trades, wins: r.wins, worst_drawdown_bps: r.worstDrawdownBps, expectancy_r: round(e.expectancy, 3), t: e.trades >= MIN_RANKED_TRADES ? round(tOf(e), 2) : null, thirds: judged.thirds.map((v) => (v === null ? null : round(v, 2))), noise: judged.noise, curve: curveOf(r, rules) }];
    });
    return ok({
      label: "Simulated",
      ...untested(playbook),
      name: playbook.name,
      program: { id: rules.id, name: rules.name },
      universe: playbook.universe,
      timeframe: playbook.timeframe,
      part,
      parts,
      tests_planned: plan.length,
      luck_bar: round(luckBar(plan.length), 2),
      min_trades,
      left_out: refused.length,
      left_out_why: refused[0] ?? null,
      axes: axes.map((a) => ({ name: a.name, label: a.label, values: a.values })),
      data: coverage((markets[0]?.candles ?? []).filter((c) => c.time >= from), playbook.timeframe),
      tests: views,
      note: `Part ${String(part + 1)} of ${String(parts)}: ask for every part before judging. The best of ${String(plan.length)} tests with no edge at all lands near t = ${luckBar(plan.length).toFixed(1)}. Prefer a version with no noise whose nearest versions also made money, then validate it: that is the only test on bars none of these saw.`,
    });
  }

  /** Runs a record again and says what matches (MN-VF-1). Anyone holding a record may check it. */
  async check(i: z.output<typeof CheckRecordInput>): Promise<Result<unknown>> {
    const { fingerprint, ...body } = i.record;
    const bad = (message: string, fix: string): Result<never> => fail(appError("invalid_input", message, { path: "record", fix }));
    const parsed = parsePlaybook(body.strategy);
    if (!parsed.ok) return bad("the strategy in this record cannot be read", "send the record as it was downloaded");
    const { playbook } = parsed;
    const { timeframe } = playbook;
    const needs = marketsOf(playbook);
    const { volume } = usesOf(playbook);
    const sameMarkets = needs.length === body.bars.length && needs.every((s) => body.bars.some((x) => x.symbol === s));
    if (timeframe !== body.timeframe || !sameMarkets || policyIssues(body.policy, body.program).length > 0) return bad("this record does not fit together", "send the record as it was downloaded");
    if (body.bars.some((x) => x.to <= x.from || (x.to - x.from) / BAR_MS[timeframe] > MAX_RECORD_BARS)) return bad(`a check plays at most ${String(MAX_RECORD_BARS)} bars`, "send the record as it was downloaded");
    const seal = await this.execution.sealAt(playbook);
    if (!seal.ok) return seal;
    if (body.bars.some((x) => x.to > seal.value)) return bad("this record reaches bars that are still kept back for validation", "try again once they are older");

    const whole = (await sha256Hex(canonicalJson(body))) === fingerprint;
    let bars: { symbol: string; same: boolean; bars: number }[];
    let markets: Market[];
    try {
      const read = await Promise.all(body.bars.map(async (x) => ({ symbol: x.symbol, maxLeverage: x.max_leverage, candles: await this.store.range(x.symbol, timeframe, x.from, x.to, volume) })));
      markets = read;
      bars = await Promise.all(body.bars.map(async (x, n) => ({ symbol: x.symbol, bars: read[n]?.candles.length ?? 0, same: (await sha256Hex(csvOf(read[n]?.candles ?? [], volume))) === x.sha256 })));
    } catch (e) {
      console.error("check", e instanceof Error ? e.message : "");
      return fail(appError("internal", "the prices could not be read", { fix: "try again in a minute" }));
    }
    if (volume && unknownVolume(markets) !== null) return bad("the volume of some of its bars is not known now, so it cannot be repeated", "try again later");
    const now = resultOf(runBacktest({ playbook, rules: body.program, policy: body.policy, markets, from: body.period.from }));
    const resultSame = canonicalJson(now) === canonicalJson(body.result);
    const engineSame = body.engine === ENGINE;
    const barsSame = bars.every((x) => x.same);
    const same = whole && barsSame && resultSame;
    const why = same
      ? "Run again just now from this record: every trade and every number is the same."
      : !whole
        ? "The record was changed after it was made."
        : !barsSame
          ? "Some of the prices it used are not the ones stored now, so it cannot be repeated exactly."
          : engineSame
            ? "The same prices gave another result. The record does not say what this strategy did."
            : "Cognis has changed how it tests since this record was made. Run the backtest again for a new one.";
    return ok({ label: "Simulated", same, record_whole: whole, engine_same: engineSame, bars, result_same: resultSame, then: { net_pnl: body.result.net_pnl, trades: body.result.trades.length }, now: { net_pnl: now.net_pnl, trades: now.trades.length }, why });
  }
}
