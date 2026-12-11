import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Criterion, draftFindings, evaluate, foreignCitations, LIMITS_OF_SIMULATION, METRICS, range, type Metric, type RunMetrics } from "./findings.js";

const runArb = (i: number): fc.Arbitrary<RunMetrics> =>
  fc.record({
    runId: fc.constant(`run_${i.toString().padStart(10, "a").slice(-10)}`),
    reportHash: fc.constant("h".repeat(64)),
    devnetTx: fc.option(fc.constant("sig"), { nil: null }),
    role: fc.constantFrom("tune" as const, "test" as const),
    strategy: fc.constantFrom("strat_aaaaaaaaaa@1", "strat_aaaaaaaaaa@2", "strat_bbbbbbbbbb@1"),
    tapeId: fc.constantFrom("tape_t1", "tape_t2", "tape_t3"),
    scenario: fc.constantFrom("holdout", "calm"),
    netPnl: fc.bigInt({ min: -(10n ** 10n), max: 10n ** 10n }),
    netPnlBps: fc.bigInt({ min: -10_000n, max: 10_000n }),
    maxDrawdownBps: fc.bigInt({ min: 0n, max: 10_000n }),
    stressScore: fc.integer({ min: 0, max: 100 }),
    shocks: fc.array(fc.record({ kind: fc.constantFrom("rug_pull", "price_wick"), loss: fc.bigInt({ min: -(10n ** 8n), max: 10n ** 8n }) }), { maxLength: 3 }),
  });

const runsArb = fc.integer({ min: 0, max: 14 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => runArb(i))));

const metricOf = (r: RunMetrics, m: Metric): bigint =>
  m === "net_pnl" ? r.netPnl : m === "net_pnl_bps" ? r.netPnlBps : m === "max_drawdown_bps" ? r.maxDrawdownBps : BigInt(r.stressScore);

const criterionArb = fc
  .record({ metric: fc.constantFrom(...METRICS), op: fc.constantFrom("<" as const, "<=" as const, ">" as const, ">=" as const), threshold: fc.bigInt({ min: -5_000n, max: 5_000n }), min_tapes: fc.integer({ min: 1, max: 3 }) })
  .map((c) => Criterion.parse({ ...c, threshold: c.threshold.toString() }));

const effort = { all_runs: 30, strategy_versions: 4, study_runs: 10 };
const study = (criteria: Criterion[]) => ({ study: "study_aaaaaaaaaa@1", question: "Does it hold?", hypothesis: "It holds.", criteria });

describe("ranges", () => {
  it("cite a real run whose value they report, with worst <= median <= best in the metric's own direction", () => {
    fc.assert(
      fc.property(runsArb, fc.constantFrom(...METRICS), (runs, m) => {
        const r = range(runs, m);
        if (runs.length === 0) return r === null;
        if (r === null) return false;
        for (const p of [r.median, r.worst, r.best]) {
          const cited = runs.find((x) => x.runId === p.run);
          expect(cited).toBeDefined();
          if (cited !== undefined) expect(metricOf(cited, m)).toBe(p.value);
        }
        const values = runs.map((x) => metricOf(x, m));
        const min = values.reduce((a, b) => (b < a ? b : a));
        const max = values.reduce((a, b) => (b > a ? b : a));
        const [worst, best] = m === "max_drawdown_bps" ? [max, min] : [min, max];
        expect(r.worst.value).toBe(worst);
        expect(r.best.value).toBe(best);
        const below = values.filter((v) => v < r.median.value).length;
        const above = values.filter((v) => v > r.median.value).length;
        expect(below).toBeLessThanOrEqual(Math.floor((values.length - 1) / 2));
        expect(above).toBeLessThanOrEqual(Math.ceil((values.length - 1) / 2));
        return true;
      }),
    );
  });
});

describe("criteria", () => {
  it("count a tape as passing only when every test run of that strategy on it meets the criterion", () => {
    fc.assert(
      fc.property(runsArb, criterionArb, (runs, c) => {
        for (const s of ["strat_aaaaaaaaaa@1", "strat_bbbbbbbbbb@1"]) {
          const res = evaluate(c, s, runs);
          const mine = runs.filter((r) => r.role === "test" && r.strategy === s);
          const ok = (v: bigint) => (c.op === "<" ? v < c.threshold : c.op === "<=" ? v <= c.threshold : c.op === ">" ? v > c.threshold : v >= c.threshold);
          const tapes = [...new Set(mine.map((r) => r.tapeId))];
          const passing = tapes.filter((t) => mine.filter((r) => r.tapeId === t).every((r) => ok(metricOf(r, c.metric))));
          expect(res.passing_tapes.sort()).toEqual(passing.sort());
          expect(res.passing_tapes.length + res.failing_tapes.length).toBe(tapes.length);
          expect(res.passed).toBe(passing.length >= c.min_tapes);
          expect(res.runs.sort()).toEqual(mine.map((r) => r.runId).sort());
        }
      }),
    );
  });

  it("parse only structured criteria", () => {
    expect(Criterion.safeParse({ metric: "net_pnl", op: ">", threshold: "0", min_tapes: 6 }).success).toBe(true);
    expect(Criterion.safeParse({ metric: "net_pnl", op: ">", threshold: 0, min_tapes: 6 }).success).toBe(false);
    expect(Criterion.safeParse({ metric: "vibes", op: ">", threshold: "0", min_tapes: 6 }).success).toBe(false);
    expect(Criterion.safeParse({ metric: "net_pnl", op: "!=", threshold: "0", min_tapes: 6 }).success).toBe(false);
    expect(Criterion.safeParse({ metric: "net_pnl", op: ">", threshold: "1.5", min_tapes: 6 }).success).toBe(false);
    expect(Criterion.safeParse({ metric: "net_pnl", op: ">", threshold: "0", min_tapes: 0 }).success).toBe(false);
  });
});

describe("findings", () => {
  // MN-SD-5: tuning runs never move an out-of-sample number, and in-sample blocks say so.
  it("keep tuning runs out of the out-of-sample results and the criteria", () => {
    fc.assert(
      fc.property(runsArb, fc.array(criterionArb, { maxLength: 3 }), (runs, criteria) => {
        const all = draftFindings(study(criteria), runs, effort, "r");
        const testOnly = draftFindings(study(criteria), runs.filter((r) => r.role === "test"), effort, "r");
        expect(all.out_of_sample).toEqual(testOnly.out_of_sample);
        expect(all.criteria).toEqual(testOnly.criteria);
        expect(all.answer).toBe(testOnly.answer);
        expect(all.what_broke_it).toEqual(testOnly.what_broke_it);
        for (const b of all.out_of_sample) expect(b.label).toBe("out-of-sample");
        for (const b of all.in_sample) expect(b.label).toBe("in-sample");
        expect(all.in_sample.reduce((n, b) => n + b.runs, 0)).toBe(runs.filter((r) => r.role === "tune").length);
      }),
    );
  });

  // MN-SD-4 and MN-SD-6.
  it("cite only the study's runs, list each once as evidence, and always carry effort and limits", () => {
    fc.assert(
      fc.property(runsArb, fc.array(criterionArb, { maxLength: 3 }), (runs, criteria) => {
        const f = draftFindings(study(criteria), runs, effort, "r");
        const ids = new Set(runs.map((r) => r.runId));
        expect(f.evidence.map((e) => e.run).sort()).toEqual([...ids].sort());
        const cited = JSON.stringify(f, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)).match(/run_[a-z0-9]{10}/g) ?? [];
        for (const id of cited) expect(ids.has(id)).toBe(true);
        expect(f.search_effort).toEqual(effort);
        expect(f.limits_of_simulation).toBe(LIMITS_OF_SIMULATION);
        expect(f.recommendation.by).toBe("agent");
      }),
    );
  });

  it("answer from the criteria and name what broke it from test runs only", () => {
    const run = (id: string, role: "tune" | "test", tape: string, pnl: bigint, loss: bigint): RunMetrics => ({
      runId: id, reportHash: "h", devnetTx: null, role, strategy: "strat_aaaaaaaaaa@1", tapeId: tape, scenario: "holdout",
      netPnl: pnl, netPnlBps: pnl, maxDrawdownBps: 100n, stressScore: 80, shocks: [{ kind: "rug_pull", loss }],
    });
    const runs = [run("run_aaaaaaaaa1", "test", "tape_1", 5n, 40n), run("run_aaaaaaaaa2", "test", "tape_2", -5n, 900n), run("run_aaaaaaaaa3", "tune", "tape_0", 9n, 5000n)];
    const c = Criterion.parse({ metric: "net_pnl_bps", op: ">", threshold: "0", min_tapes: 1 });
    const f = draftFindings(study([c]), runs, effort, "ship it");
    expect(f.answer).toBe("Does it hold? Yes: 1 of 1 tested strategy versions met every pre-registered criterion on 2 held-back tapes (strat_aaaaaaaaaa@1).");
    expect(f.what_broke_it.map((w) => w.run)).toEqual(["run_aaaaaaaaa2", "run_aaaaaaaaa1"]);
    const strict = draftFindings(study([{ ...c, min_tapes: 2 }]), runs, effort, "");
    expect(strict.answer.startsWith("Does it hold? No: 0 of 1")).toBe(true);
    expect(draftFindings(study([c]), [], effort, "").answer).toContain("Not answered yet");
  });

  it("flag run ids in the agent's text that are not the study's", () => {
    const mine = new Set(["run_aaaaaaaaaa"]);
    expect(foreignCitations("see run_aaaaaaaaaa and run_bbbbbbbbbb, run_bbbbbbbbbb", mine)).toEqual(["run_bbbbbbbbbb"]);
    expect(foreignCitations("no runs cited", mine)).toEqual([]);
  });
});
