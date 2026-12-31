import type { DurableObjectState } from "@cloudflare/workers-types";
import { Bindings, buildExecutor } from "./services.js";

// The Executor Durable Object: one for the whole app. While any deployment runs, its alarm steps
// the due ones every few seconds. It keeps nothing: what to do and who may do it are in D1, so a
// second copy, an eviction or a crash cannot trade twice (src/service/executor.ts, MN-EX-3).

const STEP_MS = 5_000;

export class ExecutorObject {
  private work: ReturnType<typeof buildExecutor> | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: unknown,
  ) {}

  private get(): ReturnType<typeof buildExecutor> {
    const parsed = Bindings.safeParse(this.env);
    if (!parsed.success) throw new Error(`executor bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
    this.work ??= buildExecutor(parsed.data, (work) => this.ctx.waitUntil(work));
    return this.work;
  }

  private async running(): Promise<boolean> {
    const w = await this.get();
    return (await w.executor.running()) || (await w.hunts.running()) || (await w.copies.running()) || (await w.hedges.running());
  }

  /** A wake: a deployment started or was asked to stop, or the minute cron came round. */
  async fetch(): Promise<Response> {
    if (await this.running()) await this.ctx.storage.setAlarm(Date.now());
    return new Response(null, { status: 204 });
  }

  async alarm(): Promise<void> {
    const w = await this.get();
    try {
      // Side by side: a slow token feed must not hold up the venue deployments.
      const done = await Promise.allSettled([w.executor.tickDue(), w.hunts.tickDue(), w.copies.tickDue(), w.hedges.tickDue()]);
      for (const d of done) if (d.status === "rejected") console.error("executor step", d.reason instanceof Error ? d.reason.message : "failed");
    } finally {
      // Set the next step even when this one failed; with nothing running, sleep until a wake.
      if (await this.running().catch(() => true)) await this.ctx.storage.setAlarm(Date.now() + STEP_MS);
    }
  }
}
