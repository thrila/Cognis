import type { DurableObjectState } from "@cloudflare/workers-types";
import type { Executor } from "../service/executor.js";
import { Bindings, buildExecutor } from "./services.js";

// The Executor Durable Object: one for the whole app. While any deployment runs, its alarm steps
// the due ones every few seconds. It keeps nothing: what to do and who may do it are in D1, so a
// second copy, an eviction or a crash cannot trade twice (src/service/executor.ts, MN-EX-3).

const STEP_MS = 5_000;

export class ExecutorObject {
  private executor: Promise<Executor> | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: unknown,
  ) {}

  private get(): Promise<Executor> {
    const parsed = Bindings.safeParse(this.env);
    if (!parsed.success) throw new Error(`executor bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
    this.executor ??= buildExecutor(parsed.data, (work) => this.ctx.waitUntil(work));
    return this.executor;
  }

  /** A wake: a deployment started or was asked to stop, or the minute cron came round. */
  async fetch(): Promise<Response> {
    if (await (await this.get()).running()) await this.ctx.storage.setAlarm(Date.now());
    return new Response(null, { status: 204 });
  }

  async alarm(): Promise<void> {
    const executor = await this.get();
    try {
      await executor.tickDue();
    } finally {
      // Set the next step even when this one failed; with nothing running, sleep until a wake.
      if (await executor.running().catch(() => true)) await this.ctx.storage.setAlarm(Date.now() + STEP_MS);
    }
  }
}
