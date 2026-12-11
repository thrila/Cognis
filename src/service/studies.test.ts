import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tapeArb } from "../../test/fixtures.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import { EXAMPLE_STRATEGY } from "../core/strategy.js";
import { encodeFrame } from "../core/tape-codec.js";
import { newTapeFrameDao } from "../dao/tape-frames.js";
import { newTapeDao } from "../dao/tapes.js";
import { newKeyLimits } from "../do/key-limits.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newScenarioRepository, newStrategyRepository, newTapeRepository } from "../repository/catalog.js";
import { newRunRepository } from "../repository/runs.js";
import { newStudyRepository } from "../repository/studies.js";
import { newAuthService, type AuthService } from "./auth.js";
import { newCatalogService, type CatalogService } from "./catalog.js";
import { newRunService, StartRunInput, type RunService } from "./runs.js";
import { CreateStudyInput, newStudyService, type StudyService } from "./studies.js";

// Studies end to end over SQLite: the tape split (MN-SD-2), one test per strategy version
// (MN-SD-3), frozen versions (MN-SD-1), findings from the study's own runs (MN-SD-4 to 6)
// and a share link that shows the findings and nothing else (MN-SD-7).

const TUNE = "tape_aaaaaaaaaa";
const TEST1 = "tape_bbbbbbbbbb";
const TEST2 = "tape_cccccccccc";
const EARLY = "tape_dddddddddd";

const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const code = <T>(r: Result<T>): string => (r.ok ? "ok" : r.error.code);

let db: TestDb;
let auth: AuthService;
let catalog: CatalogService;
let runs: RunService;
let studies: StudyService;
let notices: { userId: string; title: string; body: string }[];

beforeEach(async () => {
  notices = [];
  db = sqliteDb();
  const clock = fixedClock(1_700_000_000_000);
  let n = 1n;
  const random = () => seededRandom(n++);
  let k = 0;
  const runRepo = newRunRepository(db);
  const limits = newKeyLimits({ load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() }, clock, (id) => runRepo.exists(id));
  auth = newAuthService(newAccountRepository(db), clock, random, () => (k++).toString(16).padStart(48, "0"));
  catalog = newCatalogService(newStrategyRepository(db), newScenarioRepository(db), clock, random);
  const tapes = newTapeRepository(db);
  runs = newRunService({
    runs: runRepo,
    tapes,
    blobs: { get: () => Promise.resolve(null) },
    catalog,
    slots: { reserve: (_k, r, i) => limits.reserve(r, i), confirm: (_k, r) => limits.confirm(r), release: (_k, r) => limits.release(r), finish: (_k, r) => limits.finish(r), quota: () => limits.quota() },
    clock,
    random,
    anchor: null,
    background: () => undefined,
  });
  studies = newStudyService({ studies: newStudyRepository(db), tapes, catalog, runs, clock, random, notify: {
      system: (userId, n) => {
        notices.push({ userId, title: n.title, body: n.body });
        return Promise.resolve("ntf_aaaaaaaaaa");
      },
    },
  });

  const frames = fc.sample(tapeArb, { seed: 7, numRuns: 1 })[0] ?? [];
  const tapeDao = newTapeDao(db);
  const frameDao = newTapeFrameDao(db);
  const spans: [string, number, number][] = [
    [EARLY, 0, 500],
    [TUNE, 1_000, 2_000],
    [TEST1, 3_000, 4_000],
    [TEST2, 4_000, 5_000],
  ];
  for (const [id, startedAt, endedAt] of spans) {
    await tapeDao.insert({ id, name: id, poolAddresses: [], tickSeconds: 1, startedAt, endedAt, status: "done", r2Key: null }).run();
    await db.batch(frames.map((f) => frameDao.insert(id, { tick: f.tick, ts: f.tick * 1000, frameJson: encodeFrame(f) })));
  }
});
afterEach(() => db.close());

const studyInput = (strategy: string, extra: object = {}) =>
  CreateStudyInput.parse({
    question: "Does it survive rugs?",
    hypothesis: "It exits before the rug.",
    strategies: [strategy],
    criteria: [{ metric: "max_drawdown_bps", op: "<", threshold: "2000", min_tapes: 1 }],
    tuning_tapes: [TUNE],
    test_tapes: [TEST1, TEST2],
    test_scenarios: ["holdout", "rug_storm"],
    ...extra,
  });

const setup = async () => {
  const user = await auth.createUser(null, "u");
  const caller = { userId: user.userId, keyId: user.keyId };
  const strat = value(await catalog.createStrategy(user.userId, EXAMPLE_STRATEGY, "test", null));
  const study = value(await studies.create(user.userId, studyInput(strat.id)));
  return { user, caller, strat, study, ref: { id: study.id, version: study.version } };
};

describe("studies", () => {
  it("refuse a bad tape split, impossible criteria and unknown strategies", async () => {
    const { user, strat } = await setup();
    expect(CreateStudyInput.safeParse({ ...studyInput(strat.id), test_tapes: [TUNE] }).success).toBe(false);
    expect(CreateStudyInput.safeParse({ ...studyInput(strat.id), criteria: [{ metric: "net_pnl", op: ">", threshold: "0", min_tapes: 3 }] }).success).toBe(false);
    expect(code(await studies.create(user.userId, studyInput(strat.id, { test_tapes: [EARLY] })))).toBe("invalid_input");
    expect(code(await studies.create(user.userId, studyInput("strat_zzzzzzzzzz")))).toBe("not_found");
    expect(code(await studies.create(user.userId, studyInput(strat.id, { tuning_tapes: ["tape_eeeeeeeeee"] })))).toBe("invalid_input");
  });

  // MN-SD-1: a change is a new version; the old one is unchanged.
  it("save a change as a new version and leave the old one as it was", async () => {
    const { user, strat, study } = await setup();
    const v2 = value(await studies.create(user.userId, studyInput(strat.id, { id: study.id, question: "Does it survive liquidity crunches?" })));
    expect(v2.version).toBe(2);
    expect(value(await studies.get(user.userId, { id: study.id, version: 1 })).question).toBe("Does it survive rugs?");
    expect(value(await studies.get(user.userId, { id: study.id, version: null })).version).toBe(2);
  });

  // MN-SD-2.
  it("tune only on tuning tapes and only with the study's strategies", async () => {
    const { user, caller, strat, ref } = await setup();
    const tuned = value(await studies.tune(caller, ref, StartRunInput.parse({ strategy: strat.id, tape: TUNE, scenario: "rug_storm" })));
    expect(tuned.study).toBe(`${ref.id}@1`);
    const onTest = await studies.tune(caller, ref, StartRunInput.parse({ strategy: strat.id, tape: TEST1 }));
    expect(!onTest.ok && onTest.error.message).toContain("held-back test tape");
    const other = value(await catalog.createStrategy(user.userId, EXAMPLE_STRATEGY, "test", null));
    expect(code(await studies.tune(caller, ref, StartRunInput.parse({ strategy: other.id, tape: TUNE })))).toBe("invalid_input");
    expect(value(await studies.get(user.userId, ref)).runs).toEqual([{ run: tuned.id, role: "tune" }]);
  });

  // MN-SD-3.
  it("test a strategy version once per study version: calling again returns the same runs", async () => {
    const { user, caller, strat, ref } = await setup();
    const first = value(await studies.test(caller, ref, { id: strat.id, version: null }));
    expect(first.runs).toHaveLength(4); // 2 test tapes x 2 scenarios
    const ids = first.runs.map((r) => ("id" in r ? r.id : "error"));
    expect(ids).not.toContain("error");
    const again = value(await studies.test(caller, ref, { id: strat.id, version: 1 }));
    expect(again.runs.map((r) => ("id" in r ? r.id : "error"))).toEqual(ids);
    expect(await runs.countByStrategy(user.userId, strat.id)).toBe(4);
    const roles = value(await studies.get(user.userId, ref)).runs;
    expect(roles.filter((r) => r.role === "test").map((r) => r.run).sort()).toEqual([...ids].sort());
  });

  // MN-SD-4, MN-SD-5, MN-SD-6, MN-SD-7.
  it("publish findings from the study's runs only and share nothing else", async () => {
    const { user, caller, strat, ref } = await setup();
    const tuned = value(await studies.tune(caller, ref, StartRunInput.parse({ strategy: strat.id, tape: TUNE })));
    const tested = value(await studies.test(caller, ref, { id: strat.id, version: null }));
    const outside = value(await runs.start(caller, StartRunInput.parse({ strategy: strat.id, tape: TEST1, scenario: "calm" })));

    const foreign = await studies.publish(user.userId, ref, `compare ${outside.id}`);
    expect(!foreign.ok && foreign.error.message).toContain(outside.id);

    const published = value(await studies.publish(user.userId, ref, `held up; see ${tuned.id}`));
    const text = JSON.stringify(published.findings);
    expect(text).not.toContain(outside.id);
    const testIds = tested.runs.map((r) => ("id" in r ? r.id : ""));
    const body = published.findings;
    if (typeof body !== "object" || body === null) throw new Error("findings body");
    expect(JSON.stringify("out_of_sample" in body ? body.out_of_sample : null)).not.toContain(tuned.id);
    expect(JSON.stringify("evidence" in body ? body.evidence : null)).toContain(testIds[0] ?? "missing");
    // Search effort counts every run of the strategy, the one outside the study included.
    expect("search_effort" in body ? body.search_effort : null).toEqual({ all_runs: 6, strategy_versions: 1, study_runs: 5 });
    expect(text).toContain("constant-product");

    // The user is told, with the share link.
    expect(notices.map((n) => [n.userId, n.title])).toEqual([[user.userId, `Findings published for ${ref.id}@1`]]);
    expect(notices[0]?.body).toContain(published.share_path);
    const shareId = published.share_path.split("/").pop() ?? "";
    const shared = JSON.stringify(value(await studies.shared(shareId)));
    expect(shared).toContain(published.body_hash);
    expect(shared).not.toContain(user.userId);
    expect(shared).not.toContain(user.keyId);
    expect(shared).not.toContain("cg_");
    expect(code(await studies.shared("0".repeat(32)))).toBe("not_found");
    expect(code(await studies.shared("../x"))).toBe("not_found");

    const other = await auth.createUser(null, "other");
    expect(code(await studies.get(other.userId, ref))).toBe("not_found");
    expect(code(await studies.getFindings(other.userId, published.id))).toBe("not_found");
    expect(value(await studies.getFindings(user.userId, published.id)).body_hash).toBe(published.body_hash);
  });
});
