import { z } from "zod";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { price, usd } from "../model/fixed.js";
import { idSchema } from "../model/ids.js";
import type { Followed, RunStep, StrategyLogRepository } from "../repository/strategy-log.js";

// Following running strategies as they happen (SPEC.md "Wider strategy language"). The log is the
// truth: a reader holds the id of the last step it has, and is given what came after, in order. A
// step the log no longer keeps is named as a gap, never skipped in silence (MN-WL-6).

const Run = z.union([idSchema("dep"), idSchema("hunt"), idSchema("copy")]);
export const MAX_WAIT_S = 20;
/** The steps one answer carries; the rest come with the next. */
export const PAGE = 100;
/** Three reads a look: a connection of 55 seconds stays under the 50 a request may make on the smallest plan. */
const LOOK_MS = 4_000;
export const WatchStrategiesInput = z.strictObject({
  run: Run.optional(),
  /** The cursor of an earlier answer. Left out: from now on. */
  after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  wait_s: z.number().int().min(0).max(MAX_WAIT_S).default(0),
});
export const StreamQuery = z.object({
  run: Run.optional(),
  after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  max_s: z.coerce.number().int().min(0).max(55).default(55),
});

export interface Gap {
  readonly run: string;
  readonly after: number;
  readonly up_to: number;
  readonly why: string;
}
const gapsOf = (f: Followed, after: number): Gap[] =>
  f.cuts.map((c) => ({ run: c.run, after, up_to: c.up_to, why: "These steps are no longer kept. get_strategy_log and get_deployment show how the run stands." }));
const markOf = (m: Followed["marks"][number]) => ({
  run: m.run,
  status: m.status,
  at: m.at,
  ...(m.price === null ? {} : { price: price(BigInt(m.price)) }),
  ...(m.equity === null ? {} : m.run.startsWith("hunt_") ? { equity_lamports: m.equity } : { equity: usd(BigInt(m.equity)) }),
});
export type StreamEvent =
  | { readonly event: "from" | "step"; readonly id: number; readonly data: unknown }
  | { readonly event: "gap" | "price" | "ended"; readonly data: unknown };

export type Sleep = (ms: number) => Promise<unknown>;

export class StreamService {
  constructor(private readonly repo: Pick<StrategyLogRepository, "owns" | "follow" | "newest">) {}

  private async known(userId: string, run: string | undefined): Promise<Result<string | null>> {
    if (run === undefined) return ok(null);
    return (await this.repo.owns(userId, run)) ? ok(run) : fail(appError("not_found", "no such run", { path: "run", fix: "list_deployments, list_token_hunts and list_copies show yours" }));
  }

  /** One answer for an agent that cannot hold a connection open: what is new, waiting a little for it if asked. */
  async watch(userId: string, i: z.output<typeof WatchStrategiesInput>, sleep: Sleep): Promise<Result<unknown>> {
    const run = await this.known(userId, i.run);
    if (!run.ok) return run;
    const after = i.after ?? (await this.repo.newest());
    let f = await this.repo.follow(userId, run.value, after, PAGE);
    for (let left = i.wait_s * 1_000; left > 0 && f.steps.length === 0 && f.cuts.length === 0; left -= LOOK_MS) {
      await sleep(Math.min(left, LOOK_MS));
      f = await this.repo.follow(userId, run.value, after, PAGE);
    }
    return ok({
      gaps: gapsOf(f, after),
      steps: f.steps,
      now: f.marks.map(markOf),
      cursor: f.steps.at(-1)?.id ?? after,
      more: f.steps.length === PAGE,
      note: "Oldest first. Send cursor back as after to get what follows; nothing is missed in between.",
    });
  }

  /**
   * The same over one open connection. `from` says where it starts, so a reader that saw nothing
   * else still knows where to pick up. Steps carry their ids; prices are only ever the latest.
   */
  async *events(userId: string, q: z.output<typeof StreamQuery>, sleep: Sleep): AsyncGenerator<StreamEvent> {
    const run = q.run ?? null;
    let cursor = q.after ?? (await this.repo.newest());
    yield { event: "from", id: cursor, data: { cursor } };
    const told = new Map<string, number>();
    let priced = new Map<string, number | null>();
    const rounds = Math.max(1, Math.floor((q.max_s * 1_000) / LOOK_MS));
    for (let round = 0; round < rounds; ) {
      const f = await this.repo.follow(userId, run, cursor, PAGE);
      for (const g of gapsOf(f, cursor)) {
        if ((told.get(g.run) ?? -1) >= g.up_to) continue;
        told.set(g.run, g.up_to);
        yield { event: "gap", data: g };
      }
      for (const s of f.steps) {
        cursor = s.id;
        yield { event: "step", id: s.id, data: s satisfies RunStep };
      }
      const now = new Map(f.marks.map((m) => [m.run, m.at]));
      for (const m of f.marks) if (!priced.has(m.run) || priced.get(m.run) !== m.at) yield { event: "price", data: markOf(m) };
      for (const r of priced.keys()) if (!now.has(r)) yield { event: "ended", data: { run: r } };
      priced = now;
      // A full page has more behind it: go on at once, and do not count it as a look.
      if (f.steps.length === PAGE) continue;
      round += 1;
      if (round < rounds) await sleep(LOOK_MS);
    }
  }

  allowed = (userId: string, run: string | undefined): Promise<Result<string | null>> => this.known(userId, run);
}
