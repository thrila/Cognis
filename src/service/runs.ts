import { z } from "zod";
import { runReplay, type RunInput, type RunResult } from "../core/engine.js";
import type { RunMetrics } from "../core/findings.js";
import type { Quota, ReserveOutcome } from "../core/limits.js";
import { seededRandom, type Random } from "../core/random.js";
import { buildReport, canonicalJson, explain, type Report } from "../core/report.js";
import { holdoutShocks, presetShocks, PRESETS, type Preset, type Shock } from "../core/scenario.js";
import type { FillSettings } from "../core/shadow.js";
import { decodeFrame } from "../core/tape-codec.js";
import { timeline } from "../core/timeline.js";
import type { TapeFrame } from "../core/tape.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { idSchema, newId, versionedRef } from "../model/ids.js";
import { Bps, PercentAsBps, U64_MAX } from "../model/units.js";
import type { Clock } from "../platform/clock.js";
import { explorerUrl, type ChainAnchor } from "../platform/solana.js";
import { sha256Hex } from "../platform/hash.js";
import type { TapeRepository } from "../repository/catalog.js";
import type { NewRun, RunRepository, RunRow } from "../repository/runs.js";
import type { CatalogService, Ref } from "./catalog.js";
import { DETAILS, reportView, type Detail, type ReportView } from "./views.js";

// Runs (SPEC.md "Runs"). A start reserves a slot in the caller's KeyLimits object, writes the
// run row, confirms the slot, replays, stores the report and frees the slot. The order is the
// one TLC checked (spec/tla/RunLimits.tla).

export const START_CASH = 10_000_000_000n;
export const LINEAGE_WARNING_AT = 20;
/** Forward tests one user may have open at once. */
export const MAX_LIVE = 5;
const FRAME_PAGE = 2_000;
const SANDWICH = { thresholdMicroUsdc: 1_000_000_000n, haircutBps: Bps.parse(100) };

/** Run slots per API key: the KeyLimits Durable Object, behind an interface. */
export interface RunSlots {
  reserve(keyId: string, runId: string, idempotencyKey: string | null): Promise<ReserveOutcome>;
  confirm(keyId: string, runId: string): Promise<boolean>;
  release(keyId: string, runId: string): Promise<void>;
  finish(keyId: string, runId: string): Promise<void>;
  quota(keyId: string): Promise<Quota>;
}

/** Finished tapes in R2, one canonical JSON frame per line. */
export interface TapeBlobs {
  get(key: string): Promise<string | null>;
}

const SettingsInput = z
  .strictObject({
    delay_ticks: z.number().int().min(0).max(3).default(1),
    decay_pct: PercentAsBps.default(Bps.parse(5_000)),
    priority_fee_lamports: z.number().int().min(0).max(10_000_000).default(0),
    sandwich: z.boolean().default(false),
  })
  .default({ delay_ticks: 1, decay_pct: Bps.parse(5_000), priority_fee_lamports: 0, sandwich: false });

/**
 * A holdout run draws a hidden shock schedule from its seed (MN-SC-5). The seed is the
 * server's: with a seed of its own, a caller could compute the schedule in advance.
 */
export const HOLDOUT = "holdout";
/** Keeps the holdout draw independent of any other use of the run's seed. */
const HOLDOUT_SALT = 0x686f6c646f7574n; // "holdout"

export const StartRunInput = z.strictObject({
  strategy: versionedRef("strat"),
  scenario: z.union([z.enum(PRESETS), z.literal(HOLDOUT), versionedRef("scn")]).default("calm"),
  tape: idSchema("tape"),
  seed: z
    .string()
    .regex(/^[0-9]{1,20}$/)
    .transform((s) => BigInt(s))
    .refine((n) => n <= U64_MAX, "seed must fit in 64 bits")
    .optional(),
  idempotency_key: z.string().min(1).max(200).optional(),
  settings: SettingsInput,
  wait: z.boolean().default(true),
  /** A tuning run inside a study; the study service checks the tape and strategy. */
  study: versionedRef("study").optional(),
  /** A forward test: follow a tape that is still recording, from its next tick. */
  live: z.boolean().default(false),
})
  .refine((i) => i.scenario !== HOLDOUT || i.seed === undefined, { message: "holdout runs pick their own seed, so the shocks stay hidden until the run ends", path: ["seed"] })
  // Presets and holdouts place shocks by the tape's length, which a live run does not know yet.
  .refine((i) => !i.live || typeof i.scenario !== "string" || i.scenario === "calm", { message: 'a live run takes "calm" or a saved scenario', path: ["scenario"] })
  .refine((i) => !i.live || i.study === undefined, { message: "study runs replay finished tapes, so they cannot be live", path: ["live"] });
export type StartRunInput = z.output<typeof StartRunInput>;

export interface RunView {
  id: string;
  status: RunRow["status"];
  strategy: string;
  scenario: string;
  tape: string;
  seed: string | null;
  created_at: number;
  finished_at: number | null;
  report_hash: string | null;
  devnet_tx: string | null;
  devnet_url: string | null;
  error: string | null;
  report: ReportView | null;
  warnings: string[];
  /**
   * A forward test's window. While it runs, the report covers from_tick to through_tick, the
   * last tick recorded so far, has no hash and can still change; to_tick is set when it ends.
   */
  live: { from_tick: number; to_tick: number | null; through_tick: number | null } | null;
}

/** The ticks a run replays; null ends mean the tape's own ends. */
interface Window {
  from: number | null;
  to: number | null;
}

const WHOLE: Window = { from: null, to: null };

export interface TimelineView {
  run: string;
  first_tick: number;
  last_tick: number;
  step: number;
  pools: { pool: string; points: { tick: number; price_usd: string }[] }[];
  shocks: { shock: number; kind: Shock["kind"]; pools: string[]; start_tick: number | null; end_tick: number | null }[];
}

interface StoredSettings {
  delay_ticks: number;
  decay_bps: number;
  priority_fee_lamports: number;
  sandwich: boolean;
}

const StoredSettings = z.strictObject({
  delay_ticks: z.number().int().min(0).max(3),
  decay_bps: Bps,
  priority_fee_lamports: z.number().int().min(0),
  sandwich: z.boolean(),
});

const fillSettings = (s: StoredSettings): FillSettings => ({
  delayTicks: s.delay_ticks,
  decayBps: Bps.parse(s.decay_bps),
  priorityFeeLamports: BigInt(s.priority_fee_lamports),
  sandwich: s.sandwich ? SANDWICH : null,
});

const storedSettings = (input: StartRunInput): StoredSettings => ({
  delay_ticks: input.settings.delay_ticks,
  decay_bps: input.settings.decay_pct,
  priority_fee_lamports: input.settings.priority_fee_lamports,
  sandwich: input.settings.sandwich,
});

const isPreset = (s: string): s is Preset => PRESETS.some((p) => p === s);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export interface RunService {
  start(caller: { userId: string; keyId: string }, input: StartRunInput): Promise<Result<RunView>>;
  get(userId: string, runId: string, detail: Detail): Promise<Result<RunView>>;
  list(userId: string, limit: number): Promise<RunView[]>;
  compare(userId: string, runIds: string[]): Promise<Result<RunView[]>>;
  explain(userId: string, runId: string): Promise<Result<string[]>>;
  /** Prices per pool as the run saw them, and each shock's window: what the run view draws. */
  timeline(userId: string, runId: string): Promise<Result<TimelineView>>;
  resetWorkspace(userId: string): Promise<number>;
  /** What this key may still start; appended to every response. */
  quota(keyId: string): Promise<Quota>;
  /** A finished run's numbers from a replay checked against its stored hash (MN-SD-4). */
  measured(userId: string, runId: string): Promise<Result<Omit<RunMetrics, "role">>>;
  /** Every run of a strategy by this user, archived ones included. */
  countByStrategy(userId: string, strategyId: string): Promise<number>;
  /** Ends a live run on the ticks recorded so far and stores its report and hash. */
  stop(userId: string, runId: string): Promise<Result<RunView>>;
}

/** The memo written to devnet: enough to find and re-check the run (MN-SOL-1). */
export const anchorMemo = (row: RunRow): string =>
  `cognis:v1 run=${row.id} report_sha256=${row.reportHash ?? ""} tape=${row.tapeId} scenario=${row.preset ?? `${row.scenarioId ?? ""}@${row.scenarioVersion ?? ""}`} strategy=${row.strategyId}@${row.strategyVersion} seed=${row.seed}${row.fromTick === null ? "" : ` ticks=${String(row.fromTick)}-${String(row.toTick ?? "")}`}`;

const REUSED = "idempotency_key already used: this is the earlier run";

const label = (pool: string): string => `${pool.slice(0, 4)}…${pool.slice(-4)}`;

class Runs implements RunService {
  private readonly runs: RunRepository;
  private readonly tapes: TapeRepository;
  private readonly blobs: TapeBlobs;
  private readonly catalog: CatalogService;
  private readonly slots: RunSlots;
  private readonly clock: Clock;
  private readonly random: () => Random;
  private readonly anchor: ChainAnchor | null;
  private readonly background: (work: Promise<unknown>) => void;

  constructor(d: RunDeps) {
    this.runs = d.runs;
    this.tapes = d.tapes;
    this.blobs = d.blobs;
    this.catalog = d.catalog;
    this.slots = d.slots;
    this.clock = d.clock;
    this.random = d.random;
    this.anchor = d.anchor;
    this.background = d.background;
  }

  /** Writes the run's report hash and inputs to devnet once (MN-SOL-1: the stored hash). */
  private async anchorRun(row: RunRow): Promise<void> {
    if (this.anchor === null || row.reportHash === null) return;
    try {
      const signature = await this.anchor.anchor(anchorMemo(row));
      await this.runs.anchor(row.id, signature);
    } catch (e) {
      console.error(`devnet anchor failed for ${row.id}: ${e instanceof Error ? e.message.slice(0, 200) : "unknown error"}`);
    }
  }

  /** The tape's frames inside the window, in tick order; possibly none. */
  private async readFrames(tapeId: string, window: Window): Promise<Result<TapeFrame[]>> {
    const tape = await this.tapes.get(tapeId);
    if (tape === null) return fail(appError("not_found", `no tape ${tapeId}`, { fix: "call list_tapes" }));
    const texts: string[] = [];
    const blob = tape.r2Key === null ? null : await this.blobs.get(tape.r2Key);
    if (blob !== null) texts.push(...blob.split("\n").filter((l) => l.length > 0));
    else {
      // Page by tick up to the last frame: a recorded tape has no frame before its first
      // anchor, so a short or empty page does not mean the end.
      const last = Math.min((await this.tapes.lastFrame(tapeId))?.tick ?? -1, window.to ?? Number.MAX_SAFE_INTEGER);
      for (let from = window.from ?? 0; from <= last; from += FRAME_PAGE) {
        const page = await this.tapes.frames(tapeId, from, Math.min(from + FRAME_PAGE - 1, last));
        texts.push(...page.map((f) => f.frameJson));
      }
    }
    const frames: TapeFrame[] = [];
    for (const t of texts) {
      const f = decodeFrame(t);
      if (f === null) return fail(appError("internal", `tape ${tapeId} has a damaged frame`));
      if ((window.from === null || f.tick >= window.from) && (window.to === null || f.tick <= window.to)) frames.push(f);
    }
    return ok(frames);
  }

  private async loadFrames(tapeId: string, window: Window): Promise<Result<TapeFrame[]>> {
    const frames = await this.readFrames(tapeId, window);
    if (frames.ok && frames.value.length === 0) return fail(appError("invalid_input", `tape ${tapeId} has no frames yet`, { fix: "pick a tape with status done" }));
    return frames;
  }

  private async shocksFor(userId: string, scenario: string | Ref, frames: readonly TapeFrame[], seed: bigint): Promise<Result<{ shocks: Shock[]; key: string; id: string | null; version: number | null; preset: string | null }>> {
    if (scenario === HOLDOUT) return ok({ shocks: holdoutShocks(frames, seededRandom(seed ^ HOLDOUT_SALT)), key: HOLDOUT, id: null, version: null, preset: HOLDOUT });
    if (typeof scenario === "string") {
      if (!isPreset(scenario)) return fail(appError("invalid_input", `unknown preset ${scenario}`, { path: "scenario" }));
      return ok({ shocks: presetShocks(scenario, frames), key: scenario, id: null, version: null, preset: scenario });
    }
    const s = await this.catalog.getScenario(userId, scenario);
    if (!s.ok) return s;
    return ok({ shocks: s.value.shocks, key: s.value.id, id: s.value.id, version: s.value.version, preset: null });
  }

  /** Rebuilds the exact input of a stored run (MN-RU-1 makes the replay identical). */
  private async inputOf(row: RunRow): Promise<Result<{ input: RunInput; calm: RunInput }>> {
    const strategy = await this.catalog.getStrategy(row.userId, { id: row.strategyId, version: row.strategyVersion });
    if (!strategy.ok) return strategy;
    const frames = await this.loadFrames(row.tapeId, { from: row.fromTick, to: row.toTick });
    if (!frames.ok) return frames;
    const scenario: string | Ref = row.preset ?? { id: row.scenarioId ?? "", version: row.scenarioVersion };
    const shocks = await this.shocksFor(row.userId, scenario, frames.value, BigInt(row.seed));
    if (!shocks.ok) return shocks;
    const settings = StoredSettings.safeParse(parseJson(row.settingsJson));
    if (!settings.success) return fail(appError("internal", `run ${row.id} has damaged settings`));
    const input: RunInput = { frames: frames.value, shocks: shocks.value.shocks, strategy: strategy.value.strategy, settings: fillSettings(settings.data), startCash: START_CASH };
    return ok({ input, calm: { ...input, shocks: [] } });
  }

  private report(input: RunInput, calm: RunInput, calmIsSame: boolean): { run: RunResult; report: Report } {
    const run = runReplay(input);
    // STRESS_FORMULA: calm_pnl is this strategy's P&L under Calm. For a Calm run that is its own
    // P&L, so its shortfall is 0 and only failed checks cost points.
    const calmPnl = buildReport(calm, calmIsSame ? run : runReplay(calm), null).netPnl;
    return { run, report: buildReport(input, run, calmPnl) };
  }

  private toView(row: RunRow, warnings: string[], report: ReportView | null, through: number | null = null): RunView {
    return {
      id: row.id,
      status: row.status,
      strategy: `${row.strategyId}@${row.strategyVersion}`,
      scenario: row.preset ?? `${row.scenarioId ?? ""}@${row.scenarioVersion ?? ""}`,
      tape: row.tapeId,
      // MN-SC-5: a holdout's seed would reveal its shocks, so it is shown only once the run ends.
      seed: row.preset === HOLDOUT && row.status === "running" ? null : row.seed,
      created_at: row.createdAt,
      finished_at: row.finishedAt,
      report_hash: row.reportHash,
      devnet_tx: row.devnetTx,
      devnet_url: row.devnetTx === null ? null : explorerUrl(row.devnetTx),
      error: row.error,
      report,
      warnings,
      live: row.fromTick === null ? null : { from_tick: row.fromTick, to_tick: row.toTick, through_tick: row.toTick ?? through },
    };
  }

  /**
   * Reports are replayed from the stored inputs (MN-RU-1) so every detail level, including
   * the equity curve, is available; the stored hash proves the replay matches.
   */
  private async loadReport(row: RunRow, detail: Detail): Promise<Result<ReportView | null>> {
    if (row.reportHash === null) return ok(null);
    const rebuilt = await this.inputOf(row);
    if (!rebuilt.ok) return rebuilt;
    const { run, report } = this.report(rebuilt.value.input, rebuilt.value.calm, row.preset === "calm");
    if ((await sha256Hex(canonicalJson(report))) !== row.reportHash) return fail(appError("internal", `run ${row.id} no longer replays to its stored report`));
    return ok(reportView(report, detail, run));
  }

  /**
   * Reserves a slot, writes the run row and confirms the slot, in the order TLC checked.
   * Returns null once the run row stands, or the reply to send instead.
   */
  private async admit(keyId: string, row: NewRun): Promise<Result<RunView> | null> {
    const { userId, id: runId, idempotencyKey: idem } = row;
    const slot = await this.slots.reserve(keyId, runId, idem);
    switch (slot.kind) {
      case "duplicate": {
        const earlier = await this.runs.get(userId, slot.runId);
        return earlier === null
          ? fail(appError("conflict", "a run with this idempotency_key is still starting", { fix: "retry in a few seconds" }))
          : ok(this.toView(earlier, [REUSED], null));
      }
      case "concurrent_limit":
        return fail(appError("limit_reached", `this key already has ${slot.active} runs active`, { fix: "wait for a run to finish" }));
      case "daily_limit":
        return fail(appError("limit_reached", `this key has started ${slot.startedToday} runs today`, { fix: "wait until 00:00 UTC" }));
      case "reserved":
        break;
    }

    let created: boolean;
    try {
      created = await this.runs.create(row, MAX_LIVE);
    } catch (e) {
      await this.slots.release(keyId, runId);
      throw e;
    }
    if (!created) {
      await this.slots.release(keyId, runId);
      const earlier = idem === null ? null : await this.runs.getByIdempotencyKey(userId, idem);
      if (earlier === null && row.fromTick !== null) return fail(appError("limit_reached", `you already have ${MAX_LIVE} live runs open`, { fix: "stop_run one of them" }));
      if (earlier === null) return fail(appError("conflict", "the run could not be created"));
      return ok(this.toView(earlier, [REUSED], null));
    }
    if (!(await this.slots.confirm(keyId, runId))) {
      await this.runs.fail(runId, "run slot lease expired before the run started", this.clock.now());
      return fail(appError("conflict", "the run slot expired before the run started", { fix: "start the run again" }));
    }
    return null;
  }

  async start(caller: { userId: string; keyId: string }, input: StartRunInput): Promise<Result<RunView>> {
    const { userId, keyId } = caller;
    const idem = input.idempotency_key ?? null;
    if (idem !== null) {
      const earlier = await this.runs.getByIdempotencyKey(userId, idem);
      if (earlier !== null) return ok(this.toView(earlier, [REUSED], null));
    }
    // MN-ST-2: the strategy must parse before anything is reserved.
    const strategy = await this.catalog.getStrategy(userId, input.strategy);
    if (!strategy.ok) return strategy;
    if (input.live) return this.startLive(caller, input, strategy.value);
    const frames = await this.loadFrames(input.tape, WHOLE);
    if (!frames.ok) return frames;
    const random = this.random();
    const runId = newId("run", random);
    const seed = input.seed ?? random.nextU64();
    const scenario = await this.shocksFor(userId, input.scenario, frames.value, seed);
    if (!scenario.ok) return scenario;
    const stored = storedSettings(input);

    const refused = await this.admit(keyId, {
      id: runId,
      userId,
      strategyId: strategy.value.id,
      strategyVersion: strategy.value.version,
      scenarioId: scenario.value.id,
      scenarioVersion: scenario.value.version,
      preset: scenario.value.preset,
      tapeId: input.tape,
      seed: seed.toString(),
      settingsJson: canonicalJson(stored),
      idempotencyKey: idem,
      createdAt: this.clock.now(),
      fromTick: null,
    });
    if (refused !== null) return refused;

    try {
      const runInput: RunInput = { frames: frames.value, shocks: scenario.value.shocks, strategy: strategy.value.strategy, settings: fillSettings(stored), startCash: START_CASH };
      const { run, report } = this.report(runInput, { ...runInput, shocks: [] }, scenario.value.preset === "calm");
      const reportJson = canonicalJson(report);
      await this.runs.complete(runId, reportJson, await sha256Hex(reportJson), this.clock.now(), null);
      const row = await this.runs.get(userId, runId);
      if (row === null) return fail(appError("internal", "run row vanished"));
      this.background(this.anchorRun(row));
      const lineage = await this.runs.countLineage(userId, strategy.value.id, input.tape, scenario.value.key);
      const warnings =
        lineage > LINEAGE_WARNING_AT
          ? [`this strategy has run ${lineage} times on this tape and scenario; results tuned this hard rarely hold on new data (test on a later tape, or with scenario "holdout")`]
          : [];
      return ok(this.toView(row, warnings, input.wait ? reportView(report, "summary", run) : null));
    } catch (e) {
      await this.runs.fail(runId, e instanceof Error ? e.message.slice(0, 500) : "run failed", this.clock.now());
      return fail(appError("internal", "the run failed", { fix: "get_run shows the error" }));
    } finally {
      await this.slots.finish(keyId, runId);
    }
  }

  /**
   * A forward test starts at the tick after the last one recorded, so it can only ever see
   * ticks recorded after it began (MN-RU-2). It holds no run slot while it waits: the slot
   * counts it toward today's starts and is freed at once.
   */
  private async startLive(caller: { userId: string; keyId: string }, input: StartRunInput, strategy: { id: string; version: number }): Promise<Result<RunView>> {
    const { userId, keyId } = caller;
    const tape = await this.tapes.get(input.tape);
    if (tape === null) return fail(appError("not_found", `no tape ${input.tape}`, { fix: "call list_tapes" }));
    if (tape.status !== "recording") return fail(appError("invalid_input", `tape ${input.tape} has finished recording`, { path: "live", fix: "start it without live, or pick a tape with status recording" }));
    // A quick refusal with the count; the insert in admit is what enforces the cap under races.
    const open = await this.runs.countLive(userId);
    if (open >= MAX_LIVE) return fail(appError("limit_reached", `you already have ${open} live runs open`, { fix: "stop_run one of them" }));
    const random = this.random();
    const runId = newId("run", random);
    const seed = input.seed ?? random.nextU64();
    const scenario = await this.shocksFor(userId, input.scenario, [], seed);
    if (!scenario.ok) return scenario;
    const fromTick = ((await this.tapes.lastFrame(input.tape))?.tick ?? -1) + 1;
    const refused = await this.admit(keyId, {
      id: runId,
      userId,
      strategyId: strategy.id,
      strategyVersion: strategy.version,
      scenarioId: scenario.value.id,
      scenarioVersion: scenario.value.version,
      preset: scenario.value.preset,
      tapeId: input.tape,
      seed: seed.toString(),
      settingsJson: canonicalJson(storedSettings(input)),
      idempotencyKey: input.idempotency_key ?? null,
      createdAt: this.clock.now(),
      fromTick,
    });
    if (refused !== null) return refused;
    await this.slots.finish(keyId, runId);
    const row = await this.runs.get(userId, runId);
    if (row === null) return fail(appError("internal", "run row vanished"));
    return ok(this.toView(row, [], null));
  }

  /**
   * Closes a live run on [from_tick, to]: the report is built from exactly those recorded
   * frames, so a later replay of the same window gives the same hash (MN-RU-1). With no frame
   * in the window yet, the run fails instead. Returns the row as it now stands.
   */
  private async close(row: RunRow, to: number): Promise<RunRow> {
    const from = row.fromTick ?? 0;
    const at = this.clock.now();
    const frames = to < from ? ok([]) : await this.readFrames(row.tapeId, { from, to });
    if (!frames.ok || frames.value.length === 0) await this.runs.fail(row.id, frames.ok ? "the live run ended before any tick was recorded" : frames.error.message, at);
    else {
      const rebuilt = await this.inputOf({ ...row, toTick: to });
      if (!rebuilt.ok) await this.runs.fail(row.id, rebuilt.error.message, at);
      else {
        const { report } = this.report(rebuilt.value.input, rebuilt.value.calm, row.preset === "calm");
        const reportJson = canonicalJson(report);
        if (await this.runs.complete(row.id, reportJson, await sha256Hex(reportJson), at, to)) {
          const done = await this.runs.get(row.userId, row.id);
          if (done !== null) this.background(this.anchorRun(done));
        }
      }
    }
    // Whoever closed it first, the row now holds the outcome.
    return (await this.runs.get(row.userId, row.id)) ?? row;
  }

  /** A live run whose tape has finished recording closes on the tape's last tick. */
  private async settle(row: RunRow): Promise<RunRow> {
    if (row.status !== "running" || row.fromTick === null) return row;
    const tape = await this.tapes.get(row.tapeId);
    if (tape === null || tape.status !== "done") return row;
    return this.close(row, (await this.tapes.lastFrame(row.tapeId))?.tick ?? -1);
  }

  /** A running live run's report so far: from_tick to the last tick recorded. No hash. */
  private async provisional(row: RunRow, detail: Detail): Promise<Result<RunView>> {
    const last = (await this.tapes.lastFrame(row.tapeId))?.tick ?? -1;
    if (last < (row.fromTick ?? 0)) return ok(this.toView(row, [], null));
    const rebuilt = await this.inputOf({ ...row, toTick: last });
    if (!rebuilt.ok) return rebuilt;
    const { run, report } = this.report(rebuilt.value.input, rebuilt.value.calm, row.preset === "calm");
    return ok(this.toView(row, ["live: this report covers the ticks recorded so far and will change"], reportView(report, detail, run), last));
  }

  async stop(userId: string, runId: string): Promise<Result<RunView>> {
    const found = await this.runs.get(userId, runId);
    if (found === null) return fail(appError("not_found", `no run ${runId}`));
    if (found.fromTick === null) return fail(appError("invalid_input", `run ${runId} is not live`, { fix: "only live runs can be stopped; others finish on their own" }));
    const row = await this.settle(found);
    if (row.status === "running") await this.close(row, (await this.tapes.lastFrame(row.tapeId))?.tick ?? -1);
    return this.get(userId, runId, "summary");
  }

  async get(userId: string, runId: string, detail: Detail): Promise<Result<RunView>> {
    const found = await this.runs.get(userId, runId);
    if (found === null) return fail(appError("not_found", `no run ${runId}`));
    const row = await this.settle(found);
    if (row.status === "running" && row.fromTick !== null) return this.provisional(row, detail);
    const report = await this.loadReport(row, detail);
    return report.ok ? ok(this.toView(row, [], report.value)) : report;
  }

  async list(userId: string, limit: number): Promise<RunView[]> {
    return (await this.runs.listRecent(userId, limit)).map((row) => this.toView(row, [], null));
  }

  async compare(userId: string, runIds: string[]): Promise<Result<RunView[]>> {
    const out: RunView[] = [];
    for (const id of runIds) {
      const r = await this.get(userId, id, "summary");
      if (!r.ok) return r;
      out.push(r.value);
    }
    return ok(out);
  }

  async explain(userId: string, runId: string): Promise<Result<string[]>> {
    const row = await this.runs.get(userId, runId);
    if (row === null) return fail(appError("not_found", `no run ${runId}`));
    if (row.status !== "done" && row.status !== "archived") return fail(appError("conflict", `run ${runId} is ${row.status}`));
    const rebuilt = await this.inputOf(row);
    if (!rebuilt.ok) return rebuilt;
    const { run, report } = this.report(rebuilt.value.input, rebuilt.value.calm, row.preset === "calm");
    return ok(explain(rebuilt.value.input, run, report, label));
  }

  async timeline(userId: string, runId: string): Promise<Result<TimelineView>> {
    const row = await this.runs.get(userId, runId);
    if (row === null) return fail(appError("not_found", `no run ${runId}`));
    // A holdout's shocks stay hidden until the run ends (MN-SC-5), so only finished runs.
    if (row.status !== "done" && row.status !== "archived") return fail(appError("conflict", `run ${runId} is ${row.status}`));
    const rebuilt = await this.inputOf(row);
    if (!rebuilt.ok) return rebuilt;
    const t = timeline(rebuilt.value.input, runReplay(rebuilt.value.input));
    return ok({
      run: row.id,
      first_tick: t.firstTick,
      last_tick: t.lastTick,
      step: t.step,
      pools: t.pools.map((p) => ({ pool: p.pool, points: p.points.map((x) => ({ tick: x.tick, price_usd: x.priceUsd })) })),
      shocks: t.shocks.map((w) => ({ shock: w.shock, kind: w.kind, pools: [...w.pools], start_tick: w.startTick, end_tick: w.endTick })),
    });
  }

  resetWorkspace(userId: string): Promise<number> {
    return this.runs.archiveAll(userId);
  }

  quota(keyId: string): Promise<Quota> {
    return this.slots.quota(keyId);
  }

  countByStrategy(userId: string, strategyId: string): Promise<number> {
    return this.runs.countByStrategy(userId, strategyId);
  }

  async measured(userId: string, runId: string): Promise<Result<Omit<RunMetrics, "role">>> {
    const row = await this.runs.get(userId, runId);
    if (row === null) return fail(appError("not_found", `no run ${runId}`));
    if (row.reportHash === null) return fail(appError("conflict", `run ${runId} has not finished`));
    const rebuilt = await this.inputOf(row);
    if (!rebuilt.ok) return rebuilt;
    const { report } = this.report(rebuilt.value.input, rebuilt.value.calm, row.preset === "calm");
    if ((await sha256Hex(canonicalJson(report))) !== row.reportHash) return fail(appError("internal", `run ${row.id} no longer replays to its stored report`));
    return ok({
      runId: row.id,
      reportHash: row.reportHash,
      devnetTx: row.devnetTx,
      strategy: `${row.strategyId}@${row.strategyVersion}`,
      tapeId: row.tapeId,
      scenario: row.preset ?? `${row.scenarioId ?? ""}@${row.scenarioVersion ?? ""}`,
      netPnl: report.netPnl,
      netPnlBps: report.netPnlBps,
      maxDrawdownBps: report.maxDrawdownBps,
      stressScore: report.stressScore,
      shocks: report.shockReactions.map((s) => ({ kind: s.kind, loss: s.loss })),
    });
  }
}

export interface RunDeps {
  runs: RunRepository;
  tapes: TapeRepository;
  blobs: TapeBlobs;
  catalog: CatalogService;
  slots: RunSlots;
  clock: Clock;
  random: () => Random;
  /** Devnet anchoring, or null when no keypair is configured. */
  anchor: ChainAnchor | null;
  /** Keeps work alive after the response (the Worker's waitUntil). */
  background: (work: Promise<unknown>) => void;
}

export const newRunService = (deps: RunDeps): RunService => new Runs(deps);

export { DETAILS };
