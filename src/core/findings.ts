import { z } from "zod";

// Studies and findings (SPEC.md "Studies and findings"). Pure: the service gathers each run's
// hash-checked metrics and this module computes everything a findings report says, so every
// number comes from a run and names it (MN-SD-4), only test runs feed the out-of-sample
// section (MN-SD-5), and the search effort and limits text are always present (MN-SD-6).

export const METRICS = ["net_pnl", "net_pnl_bps", "max_drawdown_bps", "stress_score"] as const;
export type Metric = (typeof METRICS)[number];

/** Pre-registered and structured, so pass or fail is computed, never written by the agent. */
export const Criterion = z.strictObject({
  metric: z.enum(METRICS).describe("net_pnl in micro-USDC; net_pnl_bps and max_drawdown_bps in basis points; stress_score 0..100"),
  op: z.enum(["<", "<=", ">", ">="]),
  threshold: z
    .string()
    .regex(/^-?[0-9]{1,18}$/, "an integer as a string: micro-USDC, bps or score")
    .transform((s) => BigInt(s)),
  min_tapes: z.number().int().min(1).max(100).describe("how many test tapes must pass"),
});
export type Criterion = z.output<typeof Criterion>;

export type Role = "tune" | "test";

export interface RunMetrics {
  runId: string;
  reportHash: string;
  devnetTx: string | null;
  role: Role;
  /** "strat_x@2" */
  strategy: string;
  tapeId: string;
  scenario: string;
  netPnl: bigint;
  netPnlBps: bigint;
  maxDrawdownBps: bigint;
  stressScore: number;
  shocks: readonly { kind: string; loss: bigint }[];
}

export const LIMITS_OF_SIMULATION =
  "Fills use a constant-product (x*y=k) approximation of each pool, at the tape's tick granularity. " +
  "Simulated trades have no effect on other traders or on later prices. Some pools are approximated " +
  "by the nearest constant-product shape. Gaps in the recorded data are replayed as stale prices.";

const value = (r: RunMetrics, m: Metric): bigint => {
  switch (m) {
    case "net_pnl":
      return r.netPnl;
    case "net_pnl_bps":
      return r.netPnlBps;
    case "max_drawdown_bps":
      return r.maxDrawdownBps;
    case "stress_score":
      return BigInt(r.stressScore);
  }
};

const holds = (c: Criterion, v: bigint): boolean => {
  switch (c.op) {
    case "<":
      return v < c.threshold;
    case "<=":
      return v <= c.threshold;
    case ">":
      return v > c.threshold;
    case ">=":
      return v >= c.threshold;
  }
};

/** Higher is better for every metric except drawdown. */
const higherIsBetter = (m: Metric): boolean => m !== "max_drawdown_bps";

export interface Point {
  value: bigint;
  run: string;
}

export interface Range {
  /** The lower middle for an even count, so it is always a real run's value. */
  median: Point;
  worst: Point;
  best: Point;
}

export function range(runs: readonly RunMetrics[], m: Metric): Range | null {
  if (runs.length === 0) return null;
  const sorted = [...runs].sort((a, b) => {
    const d = value(a, m) - value(b, m);
    return d === 0n ? (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0) : d < 0n ? -1 : 1;
  });
  const at = (i: number): Point => {
    const r = sorted[i] ?? sorted[0];
    if (r === undefined) throw new Error("unreachable: non-empty");
    return { value: value(r, m), run: r.runId };
  };
  const low = at(0);
  const high = at(sorted.length - 1);
  return { median: at(Math.floor((sorted.length - 1) / 2)), worst: higherIsBetter(m) ? low : high, best: higherIsBetter(m) ? high : low };
}

export interface CriterionResult {
  metric: Metric;
  op: Criterion["op"];
  threshold: bigint;
  required_tapes: number;
  strategy: string;
  /** A tape passes when every test run of the strategy on it meets the criterion. */
  passing_tapes: string[];
  failing_tapes: string[];
  passed: boolean;
  runs: string[];
}

export function evaluate(criterion: Criterion, strategy: string, testRuns: readonly RunMetrics[]): CriterionResult {
  const mine = testRuns.filter((r) => r.role === "test" && r.strategy === strategy);
  const tapes = [...new Set(mine.map((r) => r.tapeId))].sort();
  const passing = tapes.filter((t) => mine.filter((r) => r.tapeId === t).every((r) => holds(criterion, value(r, criterion.metric))));
  return {
    metric: criterion.metric,
    op: criterion.op,
    threshold: criterion.threshold,
    required_tapes: criterion.min_tapes,
    strategy,
    passing_tapes: passing,
    failing_tapes: tapes.filter((t) => !passing.includes(t)),
    passed: passing.length >= criterion.min_tapes,
    runs: mine.map((r) => r.runId),
  };
}

export interface ResultsBlock {
  label: "out-of-sample" | "in-sample";
  strategy: string;
  runs: number;
  tapes: number;
  net_pnl_bps: Range | null;
  max_drawdown_bps: Range | null;
  stress_score: Range | null;
}

const block = (label: ResultsBlock["label"], strategy: string, runs: readonly RunMetrics[]): ResultsBlock => ({
  label,
  strategy,
  runs: runs.length,
  tapes: new Set(runs.map((r) => r.tapeId)).size,
  net_pnl_bps: range(runs, "net_pnl_bps"),
  max_drawdown_bps: range(runs, "max_drawdown_bps"),
  stress_score: range(runs, "stress_score"),
});

export interface SearchEffort {
  /** Every run of the study's strategies by this user, in or out of the study. */
  all_runs: number;
  /** Every saved version of the study's strategies, including abandoned ones. */
  strategy_versions: number;
  study_runs: number;
}

export interface StudyFacts {
  study: string;
  question: string;
  hypothesis: string;
  criteria: readonly Criterion[];
}

export interface Findings {
  study: string;
  question: string;
  hypothesis: string;
  answer: string;
  criteria: CriterionResult[];
  out_of_sample: ResultsBlock[];
  in_sample: ResultsBlock[];
  what_broke_it: { run: string; strategy: string; tape: string; scenario: string; shock: string; loss: bigint }[];
  search_effort: SearchEffort;
  limits_of_simulation: string;
  evidence: { run: string; role: Role; strategy: string; tape: string; scenario: string; report_hash: string; devnet_tx: string | null }[];
  recommendation: { by: "agent"; note: string; text: string };
}

const byStrategy = (runs: readonly RunMetrics[]): string[] => [...new Set(runs.map((r) => r.strategy))].sort();

export function draftFindings(study: StudyFacts, runs: readonly RunMetrics[], effort: SearchEffort, recommendation: string): Findings {
  const test = runs.filter((r) => r.role === "test");
  const tune = runs.filter((r) => r.role === "tune");
  const tested = byStrategy(test);
  const criteria = tested.flatMap((s) => study.criteria.map((c) => evaluate(c, s, test)));
  const passedAll = tested.filter((s) => criteria.filter((c) => c.strategy === s).every((c) => c.passed));
  const testTapes = new Set(test.map((r) => r.tapeId)).size;

  const answer =
    tested.length === 0
      ? `${study.question} Not answered yet: no strategy version has been tested on the held-back tapes.`
      : `${study.question} ${passedAll.length > 0 ? "Yes" : "No"}: ${passedAll.length} of ${tested.length} tested strategy versions met every pre-registered criterion on ${testTapes} held-back tapes` +
        (passedAll.length > 0 ? ` (${passedAll.join(", ")}).` : ".");

  const losses = test.flatMap((r) => r.shocks.map((s) => ({ run: r.runId, strategy: r.strategy, tape: r.tapeId, scenario: r.scenario, shock: s.kind, loss: s.loss })));
  losses.sort((a, b) => (a.loss === b.loss ? (a.run < b.run ? -1 : 1) : a.loss > b.loss ? -1 : 1));

  return {
    study: study.study,
    question: study.question,
    hypothesis: study.hypothesis,
    answer,
    criteria,
    out_of_sample: tested.map((s) => block("out-of-sample", s, test.filter((r) => r.strategy === s))),
    in_sample: byStrategy(tune).map((s) => block("in-sample", s, tune.filter((r) => r.strategy === s))),
    what_broke_it: losses.filter((l) => l.loss > 0n).slice(0, 3),
    search_effort: effort,
    limits_of_simulation: LIMITS_OF_SIMULATION,
    evidence: [...runs]
      .sort((a, b) => (a.runId < b.runId ? -1 : 1))
      .map((r) => ({ run: r.runId, role: r.role, strategy: r.strategy, tape: r.tapeId, scenario: r.scenario, report_hash: r.reportHash, devnet_tx: r.devnetTx })),
    recommendation: { by: "agent", note: "The agent's view, not a measured result.", text: recommendation },
  };
}

const RUN_ID = /run_[a-z0-9]{10}/g;

/** MN-SD-4: run ids the agent's text cites that are not runs of this study. */
export const foreignCitations = (text: string, studyRuns: ReadonlySet<string>): string[] => [...new Set(text.match(RUN_ID) ?? [])].filter((id) => !studyRuns.has(id));
