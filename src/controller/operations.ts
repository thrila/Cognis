import { z } from "zod";
import { appError, fail, ok, type AppError, type Result } from "../model/errors.js";
import { idSchema, versionedRef } from "../model/ids.js";
import type { Caller } from "../service/auth.js";
import { GUIDE } from "../service/guide.js";
import { DETAILS, StartRunInput } from "../service/runs.js";
import type { Services } from "../service/services.js";
import { NotifyInput } from "../service/notify.js";
import { CreateStudyInput } from "../service/studies.js";
import { WatchInput } from "../service/watches.js";

// Every agent operation, defined once. The HTTP API (POST /api/v1/tools/:name) and the MCP
// server register the same table, so "the same operations over MCP and /api/v1" holds by
// construction (SPEC.md Agent API). `wire` is the input shape shown to agents; each operation
// still parses its input with its own strict schema before calling a service.

export interface OpContext {
  services: Services;
  caller: Caller;
  /** The agent's name from the MCP client info, or "http". */
  agent: string;
}

export interface Operation {
  name: string;
  description: string;
  wire: z.ZodObject;
  call(ctx: OpContext, input: unknown): Promise<Result<unknown>>;
}

const pathOf = (path: readonly PropertyKey[]): string =>
  path.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`)).join("");

export const inputError = (error: z.ZodError): AppError => {
  const first = error.issues[0];
  const path = first === undefined ? "" : pathOf(first.path);
  return appError("invalid_input", first === undefined ? "invalid input" : `${path === "" ? "input" : path}: ${first.message}`, {
    path,
    fix: "check the tool's input schema; get_guide explains every field",
  });
};

const op = <W extends z.ZodObject, P extends z.ZodType>(
  name: string,
  description: string,
  wire: W,
  parse: P,
  run: (ctx: OpContext, input: z.output<P>) => Promise<Result<unknown>>,
): Operation => ({
  name,
  description,
  wire,
  call: async (ctx, input) => {
    const parsed = parse.safeParse(input ?? {});
    return parsed.success ? run(ctx, parsed.data) : fail(inputError(parsed.error));
  },
});

const same = <W extends z.ZodObject>(name: string, description: string, wire: W, run: (ctx: OpContext, input: z.output<W>) => Promise<Result<unknown>>) =>
  op(name, description, wire, wire, run);

const strategyRef = z.string().describe('strategy id, optionally with a version: "strat_ab12cd34ef@2" (latest if omitted)');
const scenarioRef = z.string().describe('a preset (calm, rug_storm, liquidity_crunch, bad_data_day), "holdout" (hidden shocks, shown in the report once the run ends; no seed allowed) or "scn_ab12cd34ef@1"');
const runId = z.string().describe("run id, e.g. run_ab12cd34ef");

const StartWire = z.strictObject({
  strategy: strategyRef,
  tape: z.string().describe("tape id from list_tapes"),
  scenario: scenarioRef.optional(),
  seed: z.string().optional().describe("decimal u64; random if omitted, and recorded on the run"),
  idempotency_key: z.string().optional().describe("send one per logical start; a retry returns the same run"),
  settings: z
    .strictObject({
      delay_ticks: z.number().int().optional(),
      decay_pct: z.number().optional(),
      priority_fee_lamports: z.number().int().optional(),
      sandwich: z.boolean().optional(),
    })
    .optional(),
  wait: z.boolean().optional().describe("return the summary report in this call (default true)"),
  study: z.string().optional().describe('a tuning run inside a study, "study_ab12cd34ef@1": only its tuning tapes are allowed'),
  live: z
    .boolean()
    .optional()
    .describe('forward test: follow a tape that is still recording, from its next tick, with scenario "calm" or a saved one. get_run shows the report so far; stop_run or the tape ending closes it'),
});

const studyRef = z.string().describe('study id, optionally with a version: "study_ab12cd34ef@2" (latest if omitted)');

const StudyWire = z.strictObject({
  id: z.string().optional().describe("an existing study id: saves its next version (a study version never changes)"),
  question: z.string().describe('e.g. "Does volume-breakout survive rugs on long-tail SOL pools?"'),
  hypothesis: z.string(),
  strategies: z.array(z.string()).describe("strategy ids (any version of each may be tuned and tested)"),
  criteria: z
    .array(
      z.strictObject({
        metric: z.enum(["net_pnl", "net_pnl_bps", "max_drawdown_bps", "stress_score"]),
        op: z.enum(["<", "<=", ">", ">="]),
        threshold: z.string().describe("integer as a string: micro-USDC for net_pnl, bps for *_bps, 0..100 for stress_score"),
        min_tapes: z.number().int().describe("test tapes that must pass"),
      }),
    )
    .describe("pre-registered pass criteria, computed by Cognis"),
  tuning_tapes: z.array(z.string()),
  test_tapes: z.array(z.string()).describe("held back: recorded after every tuning tape, used only by run_study_test"),
  test_scenarios: z.array(z.string()).optional().describe('presets or "holdout" (default ["holdout"])'),
});

/** Tuning runs inside a study go through the study service, which checks the tape split. */
const startOne = (ctx: OpContext, i: StartRunInput) => (i.study === undefined ? ctx.services.runs.start(ctx.caller, i) : ctx.services.studies.tune(ctx.caller, i.study, i));

const Empty = z.strictObject({});

const withResult = async <T>(p: Promise<T>): Promise<Result<T>> => ok(await p);

export const OPERATIONS: readonly Operation[] = [
  same("get_guide", "How to use Cognis: workflow, units, scenarios, the stress score formula and an example strategy. Read this first.", Empty, () =>
    Promise.resolve(ok({ guide: GUIDE })),
  ),
  same("get_strategy_schema", "The JSON Schema every strategy must match.", Empty, (ctx) => Promise.resolve(ok({ schema: ctx.services.catalog.strategySchema() }))),
  same("list_tapes", "Recorded market tapes you can replay.", Empty, (ctx) => withResult(ctx.services.market.listTapes())),
  same("list_pools", "Pools on the newest tape with their token symbols, DEX, latest price, liquidity and volume. A symbol or DEX is null when the tape stored none.", Empty, (ctx) => withResult(ctx.services.market.listPools())),
  same("get_market", "The latest bar for one pool.", z.strictObject({ pool: z.string() }), (ctx, i) => ctx.services.market.market(i.pool)),
  same(
    "validate_strategy",
    "Check a strategy without saving it. Returns every issue with its JSON path, a code and a fix, plus a valid example.",
    z.strictObject({ strategy: z.unknown() }),
    (ctx, i) => Promise.resolve(ok(ctx.services.catalog.validateStrategy(i.strategy))),
  ),
  same(
    "create_strategy",
    "Save a strategy. With the id of an existing strategy, saves its next version; versions never change.",
    z.strictObject({ strategy: z.unknown(), id: z.string().optional().describe("existing strategy id, to save a new version") }),
    (ctx, i) => ctx.services.catalog.createStrategy(ctx.caller.userId, i.strategy, ctx.agent, i.id ?? null),
  ),
  op("get_strategy", "A saved strategy version.", z.strictObject({ strategy: strategyRef }), z.strictObject({ strategy: versionedRef("strat") }), (ctx, i) =>
    ctx.services.catalog.getStrategy(ctx.caller.userId, i.strategy),
  ),
  same("list_strategies", "Your strategies, latest version of each.", Empty, (ctx) => withResult(ctx.services.catalog.listStrategies(ctx.caller.userId))),
  op(
    "diff_strategies",
    "What changed between two strategy versions, path by path.",
    z.strictObject({ from: strategyRef, to: strategyRef }),
    z.strictObject({ from: versionedRef("strat"), to: versionedRef("strat") }),
    (ctx, i) => ctx.services.catalog.diffStrategies(ctx.caller.userId, i.from, i.to),
  ),
  same("list_scenarios", "Presets and your saved scenarios.", Empty, async (ctx) =>
    ok({ presets: ctx.services.catalog.presets(), holdout: "hidden shocks; start_run with scenario \"holdout\" and no seed", saved: await ctx.services.catalog.listScenarios(ctx.caller.userId) }),
  ),
  same(
    "create_scenario",
    "Save a custom scenario of shocks. With the id of an existing scenario, saves its next version.",
    z.strictObject({ scenario: z.unknown(), id: z.string().optional() }),
    (ctx, i) => ctx.services.catalog.createScenario(ctx.caller.userId, i.scenario, i.id ?? null),
  ),
  op("start_run", "Replay a strategy version on a tape under a scenario. Returns the summary report when wait is true.", StartWire, StartRunInput, startOne),
  op(
    "start_batch",
    "Start up to 10 runs in one call, e.g. one strategy under every preset. Each item is a start_run input.",
    z.strictObject({ runs: z.array(StartWire).min(1).max(10) }),
    z.strictObject({ runs: z.array(StartRunInput).min(1).max(10) }),
    async (ctx, i) => {
      const out: unknown[] = [];
      for (const r of i.runs) {
        const res = await startOne(ctx, r);
        out.push(res.ok ? res.value : { error: res.error });
      }
      return ok(out);
    },
  ),
  same("stop_run", "End a live run now: its report closes on the ticks recorded so far and gets its hash.", z.strictObject({ run: runId }), (ctx, i) => ctx.services.runs.stop(ctx.caller.userId, i.run)),
  same("get_run", "A run's status and its summary report.", z.strictObject({ run: runId }), (ctx, i) => ctx.services.runs.get(ctx.caller.userId, i.run, "summary")),
  same(
    "get_report",
    "A run's report at summary, standard (adds trades) or full (adds the equity curve, events and fills) detail.",
    z.strictObject({ run: runId, detail: z.enum(DETAILS).optional() }),
    (ctx, i) => ctx.services.runs.get(ctx.caller.userId, i.run, i.detail ?? "standard"),
  ),
  same("list_runs", "Your recent runs, newest first.", z.strictObject({ limit: z.number().int().min(1).max(200).optional() }), (ctx, i) =>
    withResult(ctx.services.runs.list(ctx.caller.userId, i.limit ?? 50)),
  ),
  same("compare_runs", "Summary reports of several runs side by side.", z.strictObject({ runs: z.array(runId).min(2).max(10) }), (ctx, i) =>
    ctx.services.runs.compare(ctx.caller.userId, i.runs),
  ),
  same("explain_run", "A plain-English timeline of what happened in a run.", z.strictObject({ run: runId }), (ctx, i) => ctx.services.runs.explain(ctx.caller.userId, i.run)),
  same("get_timeline", "A finished run's prices per pool as its world saw them (shocks applied), sampled to at most 2,000 ticks, and each shock's start and end tick.", z.strictObject({ run: runId }), (ctx, i) =>
    ctx.services.runs.timeline(ctx.caller.userId, i.run),
  ),
  same("reset_workspace", "Archive all your finished runs. Strategies and scenarios are kept.", Empty, async (ctx) =>
    ok({ archived: await ctx.services.runs.resetWorkspace(ctx.caller.userId) }),
  ),
  op(
    "create_study",
    "Pre-register a study: question, hypothesis, strategies, pass criteria, tuning tapes and later held-back test tapes. A saved version never changes; send its id to save the next version.",
    StudyWire,
    CreateStudyInput,
    (ctx, i) => ctx.services.studies.create(ctx.caller.userId, i),
  ),
  op("get_study", "A study version with its runs and published findings.", z.strictObject({ study: studyRef }), z.strictObject({ study: versionedRef("study") }), (ctx, i) =>
    ctx.services.studies.get(ctx.caller.userId, i.study),
  ),
  same("list_studies", "Your studies, latest version of each.", Empty, (ctx) => withResult(ctx.services.studies.list(ctx.caller.userId))),
  op(
    "run_study_test",
    "Test a strategy version on every held-back test tape under every test scenario. Each strategy version is tested once per study version; calling again returns the same runs.",
    z.strictObject({ study: studyRef, strategy: strategyRef }),
    z.strictObject({ study: versionedRef("study"), strategy: versionedRef("strat") }),
    (ctx, i) => ctx.services.studies.test(ctx.caller, i.study, i.strategy),
  ),
  op(
    "publish_findings",
    "Draft and publish findings from the study's own runs, with your recommendation (shown as your view). Returns a read-only share link.",
    z.strictObject({ study: studyRef, recommendation: z.string().describe("your interpretation; cite only this study's run ids") }),
    z.strictObject({ study: versionedRef("study"), recommendation: z.string().max(5_000) }),
    (ctx, i) => ctx.services.studies.publish(ctx.caller.userId, i.study, i.recommendation),
  ),
  op(
    "notify_user",
    "Notify your user (inbox, and Telegram or webhook per their settings). Plain text; links only through `links`. 20 an hour per key, 5 urgent; the same dedupe_key within 30 minutes merges.",
    z.strictObject({
      title: z.string().describe("at most 80 characters"),
      body: z.string().optional().describe("at most 500 characters, plain text, no outside links"),
      severity: z.enum(["info", "notable", "urgent"]).optional(),
      links: z.strictObject({ run: z.string().optional(), strategy: z.string().optional(), pool: z.string().optional() }).optional(),
      dedupe_key: z.string().optional(),
    }),
    NotifyInput,
    (ctx, i) => ctx.services.notify.notify(ctx.caller, ctx.agent, i),
  ),
  same(
    "list_notifications",
    "Notifications this key has sent, newest first, with each delivery's status.",
    z.strictObject({ since: z.number().int().min(0).optional().describe("UTC ms"), limit: z.number().int().min(1).max(200).optional() }),
    (ctx, i) => withResult(ctx.services.notify.sentBy(ctx.caller.keyId, i.since ?? 0, i.limit ?? 50)),
  ),
  same(
    "create_watch",
    "Leave a standing question checked on every live tick, e.g. any pool over $50k liquidity whose 1h volume doubles. Same universe and conditions as a strategy entry. When it holds you are notified (source watch), then it stays quiet for cooldown_ticks. At most 20 per workspace.",
    WatchInput,
    (ctx, i) => ctx.services.watches.create(ctx.caller.userId, i),
  ),
  same("list_watches", "Your watches and when each last fired.", z.strictObject({}), async (ctx) => ok(await ctx.services.watches.list(ctx.caller.userId))),
  op("delete_watch", "Delete a watch.", z.strictObject({ watch: z.string().describe("watch_ id") }), z.strictObject({ watch: idSchema("watch") }), (ctx, i) =>
    ctx.services.watches.remove(ctx.caller.userId, i.watch),
  ),
  op("get_findings", "Published findings by id.", z.strictObject({ findings: z.string().describe("fnd_ id") }), z.strictObject({ findings: idSchema("fnd") }), (ctx, i) =>
    ctx.services.studies.getFindings(ctx.caller.userId, i.findings),
  ),
];

export const operation = (name: string): Operation | undefined => OPERATIONS.find((o) => o.name === name);
