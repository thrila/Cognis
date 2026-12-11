import { z } from "zod";
import { canonicalJson } from "../core/report.js";
import { Criterion, draftFindings, foreignCitations, type Findings, type RunMetrics } from "../core/findings.js";
import type { Random } from "../core/random.js";
import { PRESETS } from "../core/scenario.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { idSchema, newId, versionedRef } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { randomHex } from "../platform/entropy.js";
import { sha256Hex } from "../platform/hash.js";
import type { TapeRepository } from "../repository/catalog.js";
import type { StudyRepository, StudyRow } from "../repository/studies.js";
import type { CatalogService, Ref } from "./catalog.js";
import type { NotifyService } from "./notify.js";
import { HOLDOUT, StartRunInput, type RunService, type RunView } from "./runs.js";
import { jsonSafe } from "./views.js";

// Studies (SPEC.md "Studies and findings"). A study version is immutable (MN-SD-1); tuning
// runs may only use its tuning tapes (MN-SD-2); test runs go through `test` only, one run per
// strategy version, test tape and test scenario, made unique by a derived idempotency key
// (MN-SD-3); findings are computed from hash-checked replays of the study's own runs.

const TestScenario = z.union([z.enum(PRESETS), z.literal(HOLDOUT)]);

export const CreateStudyInput = z
  .strictObject({
    id: idSchema("study").optional().describe("an existing study id: saves its next version"),
    question: z.string().min(5).max(500),
    hypothesis: z.string().min(5).max(1000),
    strategies: z.array(idSchema("strat")).min(1).max(10),
    criteria: z.array(Criterion).min(1).max(10),
    tuning_tapes: z.array(idSchema("tape")).min(1).max(20),
    test_tapes: z.array(idSchema("tape")).min(1).max(20),
    test_scenarios: z.array(TestScenario).min(1).max(5).default([HOLDOUT]),
  })
  .refine((s) => s.criteria.every((c) => c.min_tapes <= s.test_tapes.length), { message: "a criterion needs more test tapes than the study has", path: ["criteria"] })
  .refine((s) => !s.tuning_tapes.some((t) => s.test_tapes.includes(t)), { message: "a tape cannot be both a tuning and a test tape", path: ["test_tapes"] });
export type CreateStudyInput = z.output<typeof CreateStudyInput>;

const Stored = z.object({
  strategies: z.array(z.string()),
  criteria: z.array(Criterion),
  tuning: z.array(z.string()),
  test: z.array(z.string()),
  scenarios: z.array(TestScenario),
});

export interface StudyView {
  id: string;
  version: number;
  ref: string;
  question: string;
  hypothesis: string;
  strategies: string[];
  criteria: unknown;
  tuning_tapes: string[];
  test_tapes: string[];
  test_scenarios: string[];
  created_at: number;
  runs: { run: string; role: "tune" | "test" }[];
  findings: { id: string; share_path: string; created_at: number }[];
}

export interface PublishedFindings {
  id: string;
  study: string;
  share_path: string;
  body_hash: string;
  findings: unknown;
}

export interface StudyTest {
  study: string;
  strategy: string;
  runs: (RunView | { tape: string; scenario: string; error: unknown })[];
}

export interface StudyService {
  create(userId: string, input: CreateStudyInput): Promise<Result<StudyView>>;
  get(userId: string, ref: Ref): Promise<Result<StudyView>>;
  list(userId: string): Promise<StudyView[]>;
  /** A tuning run: start_run with `study`, on one of its tuning tapes only (MN-SD-2). */
  tune(caller: { userId: string; keyId: string }, study: Ref, input: StartRunInput): Promise<Result<RunView & { study: string }>>;
  /** Every test run of a strategy version: each test tape under each test scenario, once (MN-SD-3). */
  test(caller: { userId: string; keyId: string }, study: Ref, strategy: Ref): Promise<Result<StudyTest>>;
  publish(userId: string, study: Ref, recommendation: string): Promise<Result<PublishedFindings>>;
  getFindings(userId: string, id: string): Promise<Result<PublishedFindings>>;
  /** The public share link: the findings body and nothing else (MN-SD-7). */
  shared(shareId: string): Promise<Result<unknown>>;
}

export interface StudyDeps {
  studies: StudyRepository;
  tapes: TapeRepository;
  catalog: CatalogService;
  runs: RunService;
  clock: Clock;
  random: () => Random;
  /** Tells the user when findings are published (SPEC.md Studies: "notify the user"). */
  notify: Pick<NotifyService, "system"> | null;
}

const notFound = (what: string) => fail<never>(appError("not_found", `no ${what}`, { fix: "check the id; list_studies shows yours" }));
const refText = (r: { id: string; version: number }) => `${r.id}@${r.version}`;
const sharePath = (shareId: string) => `/share/${shareId}`;
const SHARE_ID = /^[0-9a-f]{32}$/;
/** Our own stored JSON; Stored and Criterion still parse what comes out. */
const json = (text: string): unknown => JSON.parse(text);

class Studies implements StudyService {
  constructor(private readonly d: StudyDeps) {}

  private stored(row: StudyRow): z.infer<typeof Stored> {
    return Stored.parse({
      strategies: json(row.strategiesJson),
      criteria: json(row.criteriaJson),
      tuning: json(row.tuningTapesJson),
      test: json(row.testTapesJson),
      scenarios: json(row.testScenariosJson),
    });
  }

  private async view(row: StudyRow): Promise<StudyView> {
    const s = this.stored(row);
    const runs = await this.d.studies.runsOf(row.id, row.version);
    const findings = (await this.d.studies.findingsOf(row.userId, row.id)).filter((f) => f.studyVersion === row.version);
    return {
      id: row.id,
      version: row.version,
      ref: refText(row),
      question: row.question,
      hypothesis: row.hypothesis,
      strategies: s.strategies,
      criteria: jsonSafe(s.criteria),
      tuning_tapes: s.tuning,
      test_tapes: s.test,
      test_scenarios: s.scenarios,
      created_at: row.createdAt,
      runs: runs.map((r) => ({ run: r.runId, role: r.role })),
      findings: findings.map((f) => ({ id: f.id, share_path: sharePath(f.shareId), created_at: f.createdAt })),
    };
  }

  async create(userId: string, input: CreateStudyInput): Promise<Result<StudyView>> {
    for (const id of input.strategies) {
      if (!(await this.d.catalog.getStrategy(userId, { id, version: null })).ok) return fail(appError("not_found", `no strategy ${id}`, { path: "strategies" }));
    }
    const tapes = [];
    for (const id of [...input.tuning_tapes, ...input.test_tapes]) {
      const t = await this.d.tapes.get(id);
      if (t === null || t.status !== "done" || t.endedAt === null) return fail(appError("invalid_input", `tape ${id} is not a finished tape`, { fix: "pick tapes with status done from list_tapes" }));
      tapes.push(t);
    }
    // Test tapes are recorded later in time than every tuning tape.
    const tuningEnd = Math.max(...tapes.filter((t) => input.tuning_tapes.includes(t.id)).map((t) => t.endedAt ?? 0));
    const early = tapes.find((t) => input.test_tapes.includes(t.id) && t.startedAt < tuningEnd);
    if (early !== undefined) return fail(appError("invalid_input", `test tape ${early.id} starts before the last tuning tape ends`, { path: "test_tapes", fix: "hold back tapes recorded after the tuning tapes" }));
    if (input.id !== undefined && (await this.d.studies.get(userId, input.id, null)) === null) return notFound(`study ${input.id}`);

    const id = input.id ?? newId("study", this.d.random());
    const version = await this.d.studies.createVersion({
      id,
      userId,
      question: input.question,
      hypothesis: input.hypothesis,
      strategiesJson: JSON.stringify(input.strategies),
      criteriaJson: canonicalJson(input.criteria),
      tuningTapesJson: JSON.stringify(input.tuning_tapes),
      testTapesJson: JSON.stringify(input.test_tapes),
      testScenariosJson: JSON.stringify(input.test_scenarios),
      createdAt: this.d.clock.now(),
    });
    const row = await this.d.studies.get(userId, id, version);
    return row === null ? fail(appError("internal", "study row vanished")) : ok(await this.view(row));
  }

  async get(userId: string, ref: Ref): Promise<Result<StudyView>> {
    const row = await this.d.studies.get(userId, ref.id, ref.version);
    return row === null ? notFound(`study ${ref.id}`) : ok(await this.view(row));
  }

  async list(userId: string): Promise<StudyView[]> {
    return Promise.all((await this.d.studies.listLatest(userId)).map((r) => this.view(r)));
  }

  async tune(caller: { userId: string; keyId: string }, ref: Ref, input: StartRunInput): Promise<Result<RunView & { study: string }>> {
    const row = await this.d.studies.get(caller.userId, ref.id, ref.version);
    if (row === null) return notFound(`study ${ref.id}`);
    const s = this.stored(row);
    if (!s.tuning.includes(input.tape)) {
      const why = s.test.includes(input.tape) ? "it is a held-back test tape; test it with run_study_test" : "it is not one of the study's tuning tapes";
      return fail(appError("invalid_input", `tape ${input.tape} cannot be tuned on in ${refText(row)}: ${why}`, { path: "tape" }));
    }
    if (!s.strategies.includes(input.strategy.id)) return fail(appError("invalid_input", `strategy ${input.strategy.id} is not part of ${refText(row)}`, { path: "strategy" }));
    const run = await this.d.runs.start(caller, input);
    if (!run.ok) return run;
    await this.d.studies.addRun({ runId: run.value.id, studyId: row.id, studyVersion: row.version, role: "tune" });
    return ok({ ...run.value, study: refText(row) });
  }

  async test(caller: { userId: string; keyId: string }, ref: Ref, strategyRef: Ref): Promise<Result<StudyTest>> {
    const row = await this.d.studies.get(caller.userId, ref.id, ref.version);
    if (row === null) return notFound(`study ${ref.id}`);
    const s = this.stored(row);
    if (!s.strategies.includes(strategyRef.id)) return fail(appError("invalid_input", `strategy ${strategyRef.id} is not part of ${refText(row)}`, { path: "strategy" }));
    const strategy = await this.d.catalog.getStrategy(caller.userId, strategyRef);
    if (!strategy.ok) return strategy;
    const strat = refText(strategy.value);
    const runs: StudyTest["runs"] = [];
    for (const tape of s.test) {
      for (const scenario of s.scenarios) {
        // One run per (study version, strategy version, tape, scenario): calling again returns
        // the same run instead of testing twice (MN-SD-3).
        const idem = `study:${refText(row)}:${strat}:${tape}:${scenario}`;
        const started = await this.d.runs.start(caller, StartRunInput.parse({ strategy: strat, tape, scenario, idempotency_key: idem }));
        if (!started.ok) {
          runs.push({ tape, scenario, error: started.error });
          continue;
        }
        const v = started.value;
        // A run made outside the study with this key must match exactly, or it is not this test.
        if (v.strategy !== strat || v.tape !== tape || v.scenario !== scenario) {
          runs.push({ tape, scenario, error: appError("conflict", `idempotency key ${idem} was used for a different run`) });
          continue;
        }
        await this.d.studies.addRun({ runId: v.id, studyId: row.id, studyVersion: row.version, role: "test" });
        runs.push(v);
      }
    }
    return ok({ study: refText(row), strategy: strat, runs });
  }

  async publish(userId: string, ref: Ref, recommendation: string): Promise<Result<PublishedFindings>> {
    const row = await this.d.studies.get(userId, ref.id, ref.version);
    if (row === null) return notFound(`study ${ref.id}`);
    const s = this.stored(row);
    const members = await this.d.studies.runsOf(row.id, row.version);
    const foreign = foreignCitations(recommendation, new Set(members.map((m) => m.runId)));
    if (foreign.length > 0) {
      return fail(appError("invalid_input", `the recommendation cites runs outside ${refText(row)}: ${foreign.join(", ")}`, { path: "recommendation", fix: "cite only runs listed by get_study" }));
    }
    const metrics: RunMetrics[] = [];
    for (const m of members) {
      const r = await this.d.runs.measured(userId, m.runId);
      // A run that failed or is still running has no numbers to cite; it still counts as effort.
      if (r.ok) metrics.push({ ...r.value, role: m.role });
    }
    let allRuns = 0;
    let versions = 0;
    for (const id of s.strategies) {
      allRuns += await this.d.runs.countByStrategy(userId, id);
      const latest = await this.d.catalog.getStrategy(userId, { id, version: null });
      versions += latest.ok ? latest.value.version : 0;
    }
    const findings: Findings = draftFindings(
      { study: refText(row), question: row.question, hypothesis: row.hypothesis, criteria: s.criteria },
      metrics,
      { all_runs: allRuns, strategy_versions: versions, study_runs: members.length },
      recommendation,
    );
    const bodyJson = canonicalJson(findings);
    const random = this.d.random();
    const published = { id: newId("fnd", random), userId, studyId: row.id, studyVersion: row.version, shareId: randomHex(16), bodyJson, bodyHash: await sha256Hex(bodyJson), createdAt: this.d.clock.now() };
    await this.d.studies.addFindings(published);
    if (this.d.notify !== null) {
      await this.d.notify.system(userId, {
        source: "system",
        severity: "notable",
        title: `Findings published for ${refText(row)}`,
        body: `${findings.answer.slice(0, 380)}
Share link: ${sharePath(published.shareId)}`,
        links: {},
      });
    }
    return ok({ id: published.id, study: refText(row), share_path: sharePath(published.shareId), body_hash: published.bodyHash, findings: json(bodyJson) });
  }

  async getFindings(userId: string, id: string): Promise<Result<PublishedFindings>> {
    const f = await this.d.studies.getFindings(userId, id);
    if (f === null) return notFound(`findings ${id}`);
    return ok({ id: f.id, study: `${f.studyId}@${f.studyVersion}`, share_path: sharePath(f.shareId), body_hash: f.bodyHash, findings: json(f.bodyJson) });
  }

  async shared(shareId: string): Promise<Result<unknown>> {
    if (!SHARE_ID.test(shareId)) return notFound("shared findings");
    const f = await this.d.studies.findingsByShare(shareId);
    return f === null ? notFound("shared findings") : ok({ findings: json(f.bodyJson), body_hash: f.bodyHash });
  }
}

export const newStudyService = (deps: StudyDeps): StudyService => new Studies(deps);

export const StudyRefInput = versionedRef("study");
