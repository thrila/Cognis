import { z } from "zod";
import { AgentStep, step, stepSchema, tally, type SignalTally } from "../core/step-log.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { idSchema } from "../model/ids.js";
import { COGNIS, MAX_KEPT, STEP_KINDS, type KeptStep } from "../model/steps.js";
import type { Clock } from "../platform/clock.js";
import type { StrategyLogRepository } from "../repository/strategy-log.js";

// Reading a strategy's log, and an agent adding to it (SPEC.md "Strategy logs").

const RunId = z.union([idSchema("dep"), idSchema("hunt"), idSchema("copy")]);
export const ReadLogInput = z.strictObject({ run: RunId, kind: z.enum(STEP_KINDS).optional(), symbol: z.string().max(60).optional(), thread: z.string().max(80).optional(), before: z.number().int().min(1).optional(), limit: z.number().int().min(1).max(500).default(100) });
export const WriteLogInput = z.strictObject({ run: RunId, step: AgentStep });

/** What one run's agents may write in an hour, so notes never crowd out what happened. */
const HOURLY = 60;
const HOUR_MS = 3_600_000;

export class StrategyLogService {
  constructor(
    private readonly repo: StrategyLogRepository,
    private readonly clock: Clock,
  ) {}

  private missing = (): Result<never> => fail(appError("not_found", "no such run", { path: "run", fix: "list_deployments, list_token_hunts and list_copies show yours" }));

  schema = (): Result<unknown> => ok(stepSchema());

  async read(userId: string, i: z.output<typeof ReadLogInput>): Promise<Result<{ run: string; steps: KeptStep[]; signals: SignalTally[]; more: number | null }>> {
    if (!(await this.repo.owns(userId, i.run))) return this.missing();
    const [steps, all] = await Promise.all([this.repo.read(i.run, i), i.before === undefined ? this.repo.read(i.run, { limit: MAX_KEPT }) : Promise.resolve([])]);
    return ok({ run: i.run, steps, signals: tally(all.filter((s) => s.by === COGNIS)), more: steps.length === i.limit ? (steps.at(-1)?.id ?? null) : null });
  }

  async write(userId: string, agent: string, i: z.output<typeof WriteLogInput>): Promise<Result<unknown>> {
    if (!(await this.repo.owns(userId, i.run))) return this.missing();
    const now = this.clock.now();
    const { kind, name, text, signals, values, symbol, thread } = i.step;
    const made = step(kind, name, text, { signals, values, symbol: symbol ?? null, thread: thread ?? null });
    // The name an agent gives itself is shown with a word before it, so it can never read "cognis" (MN-LG-2).
    const by = `agent: ${agent.slice(0, 60)}`;
    if (await this.repo.add(userId, i.run, now, by, made, now - HOUR_MS, HOURLY)) return ok({ run: i.run, written: true, by });
    return (await this.repo.written(i.run, now - HOUR_MS)) >= HOURLY
      ? fail(appError("limit_reached", `at most ${String(HOURLY)} steps an hour can be added to a run`, { fix: "keep to what changes a decision" }))
      : fail(appError("conflict", "this run has ended", { fix: "only a running strategy's log can be added to" }));
  }
}
