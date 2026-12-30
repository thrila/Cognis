import { z } from "zod";
import { rewriteVariables } from "../core/script/variables.js";
import { parseFile } from "../core/playbook.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { idSchema, versionedRef } from "../model/ids.js";
import { parsedFile, type ExecutionService } from "./execution.js";

// One strategy from its file to its runs (SPEC.md "Agents over a whole strategy"): where it stands,
// its variables, and running it again. Everything here goes through the execution service, so it can
// do nothing that service would refuse.

export const PhasesInput = z.strictObject({ playbook: versionedRef("play"), program: z.string().min(1).max(40).optional() });
const Change = z
  .strictObject({ value: z.union([z.number(), z.boolean()]).optional(), min: z.number().optional(), max: z.number().optional(), step: z.number().positive().optional(), label: z.string().max(60).optional() })
  .refine((c) => Object.values(c).some((v) => v !== undefined), "say what to change: value, min, max, step or label");
export const VariablesInput = z.strictObject({
  playbook: versionedRef("play"),
  set: z.record(z.string().min(1).max(60), Change).refine((s) => Object.keys(s).length > 0, "name at least one variable"),
  save: z.boolean().default(true),
});
export const RestartInput = z.strictObject({ deployment: idSchema("dep") });

const Saved = z.object({ id: z.string(), version: z.number(), name: z.string(), universe: z.array(z.string()), timeframe: z.string(), older: z.boolean(), spec: z.unknown(), stage: z.enum(["test", "validating", "failed", "paper", "live"]) });
const Ready = z.object({ program: z.string(), validation: z.looseObject({}).nullable(), paper: z.looseObject({ passed: z.boolean() }).nullable(), tradable: z.boolean(), next: z.string() });
const Run = z.object({ id: z.string(), playbook: z.string(), mode: z.enum(["paper", "sandbox", "live"]), status: z.string(), program: z.string(), starting: z.string(), equity: z.string(), created_at: z.number(), ended_at: z.number().nullable() });

type State = "done" | "now" | "failed" | "waiting" | "yours";

export class LifecycleService {
  constructor(private readonly x: Pick<ExecutionService, "get" | "create" | "readiness" | "restart"> & { deployments(userId: string): Promise<unknown> }) {}

  async phases(userId: string, i: z.output<typeof PhasesInput>): Promise<Result<unknown>> {
    const got = await this.x.get(userId, i.playbook);
    if (!got.ok) return got;
    const s = Saved.parse(got.value);
    const ref = `${s.id}@${String(s.version)}`;
    const [ready, all] = await Promise.all([this.x.readiness(userId, { playbook: { id: s.id, version: s.version }, program: i.program }), this.x.deployments(userId)]);
    if (!ready.ok) return ready;
    const r = Ready.parse(ready.value);
    const { program } = r;
    const runs = z.array(Run).parse(all).filter((d) => d.playbook === ref);
    const file = parsedFile(s.spec);
    const read = file === null ? null : parseFile(file);
    const script = read?.ok === true && read.playbook.kind === "script" ? read.playbook.script : null;
    const variables = (script?.params ?? []).map((p) => ({ name: p.name, label: p.label, value: p.value, ...(p.range ?? {}) }));
    const open = s.stage === "test";
    const passed = s.stage === "paper" || s.stage === "live";
    const active = runs.find((d) => d.mode !== "live" && (d.status === "active" || d.status === "stopping"));
    const live = runs.find((d) => d.mode === "live" && (d.status === "active" || d.status === "stopping"));
    const phase = (name: string, state: State, says: string, tools: readonly string[]) => ({ name, state, says, tools });
    const phases = [
      phase("build", "done", `Version ${String(s.version)}, ${String(variables.length)} ${variables.length === 1 ? "variable" : "variables"}, ${s.universe.join(", ")} on ${s.timeframe} bars`, ["get_playbook", "set_variables", "create_playbook", "inspect_playbook"]),
      phase("test", open ? "now" : "done", open ? "Try it on past prices, then try other values. Each backtest is kept" : "Closed since validation began. Its tests can be read and replayed", open ? ["backtest_playbook", "optimize_playbook", "sweep_playbook", "match_programs", "run_scenario", "list_backtests"] : ["list_backtests", "get_backtest", "run_scenario", "set_variables"]),
      phase("validate", passed ? "done" : s.stage === "failed" ? "failed" : open ? "waiting" : "now", passed ? `Passed on ${program}` : s.stage === "failed" ? `Did not pass on ${program}. Save a new version, or validate it again later` : open ? "Validating closes its tests for good" : "Being validated. If it was cut off, run it again", passed ? [] : ["run_validation"]),
      phase("paper", r.paper?.passed === true ? "done" : active !== undefined || passed ? "now" : "waiting", r.paper?.passed === true ? "Paper trial passed" : active !== undefined ? "Running" : passed ? "Ready to start its paper trial" : "Opens after a passed validation", active === undefined ? (passed ? ["start_deployment", "restart_deployment"] : []) : ["get_deployment", "get_strategy_log", "tighten_guardrails", "stop_deployment"]),
      // MN-LC-1
      phase("live", live !== undefined ? "now" : r.tradable ? "yours" : "waiting", live !== undefined ? "Running" : r.tradable ? "Ready. Only the user can start it, in the web app" : "Opens after a passed validation and paper trial", live === undefined ? [] : ["get_deployment", "tighten_guardrails", "stop_deployment"]),
    ];
    const next = active !== undefined && r.paper?.passed !== true ? "get_deployment shows how the run is going" : r.next;
    return ok({ playbook: ref, stage: s.stage, name: s.name, universe: s.universe, timeframe: s.timeframe, program, phases, variables, runs: runs.map(({ playbook: _own, ...d }) => d), next });
  }

  async setVariables(userId: string, agent: string, i: z.output<typeof VariablesInput>): Promise<Result<unknown>> {
    const got = await this.x.get(userId, i.playbook);
    if (!got.ok) return got;
    const s = Saved.parse(got.value);
    const file = parsedFile(s.spec);
    const read = file === null ? null : parseFile(file);
    if (file === null || read?.ok !== true || read.playbook.kind !== "script") return fail(appError("conflict", "only a strategy file has variables", { fix: "get_playbook shows an older one as a file: save that with create_playbook" }));
    const was = read.playbook.script.params;
    const done = rewriteVariables(file.source, was, i.set);
    if (!done.ok) return fail(appError("invalid_input", done.issue.message, { path: "set", fix: `line ${String(done.issue.line)}` }));
    // A value once passed beside the file is now written in it.
    const kept = Object.fromEntries(Object.entries(file.params ?? {}).filter(([name]) => !Object.hasOwn(i.set, name)));
    const next = { ...file, source: done.source, params: kept };
    const now = parseFile(next);
    if (!now.ok || now.playbook.kind !== "script") return fail(appError("invalid_input", now.ok ? "the file could not be read" : (now.issues[0]?.message ?? "the file could not be read"), { path: "set" }));
    const variables = now.playbook.script.params.map((p) => ({ name: p.name, label: p.label, value: p.value, ...(p.range ?? {}), changed: Object.hasOwn(i.set, p.name) }));
    if (!i.save) return ok({ saved: null, draft: next, variables, note: "Not saved. Pass draft to backtest_playbook or optimize_playbook to try it." });
    const saved = await this.x.create(userId, next, agent, s.id);
    return saved.ok ? ok({ saved: saved.value, from: `${s.id}@${String(s.version)}`, variables, note: "A new version, not tested yet. A run already going keeps the version it started with." }) : saved;
  }

  restart = (userId: string, i: z.output<typeof RestartInput>): Promise<Result<unknown>> => this.x.restart(userId, i.deployment);
}
