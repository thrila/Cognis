import type { DurableObjectState } from "@cloudflare/workers-types";
import { z } from "zod";
import {
  CONCURRENT_LIMIT,
  confirm,
  DAILY_LIMIT,
  emptyLimits,
  expired,
  finish,
  nextAlarm,
  quota,
  release,
  reserve,
  settleExpired,
  type LimitState,
  type Quota,
  type ReserveOutcome,
} from "../core/limits.js";
import { admit, type AdmitOutcome } from "../core/notify.js";
import { systemClock, type Clock } from "../platform/clock.js";
import { newRunRepository } from "../repository/runs.js";

// The KeyLimits Durable Object: one per API key (spec/tla/RunLimits.tla). The state machine is
// src/core/limits.ts; this file loads and saves it. Every change is computed from the state in
// memory and assigned with no await in between, so two requests can never act on the same
// stale count, whatever the runtime interleaves.

export const RESERVE_LEASE_MS = 30_000;
/** Longer than any run may take; the run service stops runs well before this. */
export const RUN_LEASE_MS = 15 * 60_000;

export interface LimitStore {
  load(): Promise<LimitState | undefined>;
  save(state: LimitState): Promise<void>;
  setAlarm(at: number | null): Promise<void>;
}

export interface KeyLimits {
  reserve(runId: string, idempotencyKey: string | null): Promise<ReserveOutcome>;
  /** False when the reservation is gone (its lease expired): the caller must not start the run. */
  confirm(runId: string): Promise<boolean>;
  release(runId: string): Promise<void>;
  finish(runId: string): Promise<void>;
  alarm(): Promise<void>;
  quota(): Promise<Quota>;
  /** Rate limits and dedupe for one notification, decided atomically for this key (MN-NT-3). */
  admitNotification(id: string, dedupeKey: string | null, urgent: boolean): Promise<AdmitOutcome>;
  snapshot(): Promise<LimitState>;
}

export interface KeyLimitsConfig {
  concurrentLimit: number;
  dailyLimit: number;
}

const DEFAULTS: KeyLimitsConfig = { concurrentLimit: CONCURRENT_LIMIT, dailyLimit: DAILY_LIMIT };

interface Box {
  state: LimitState;
}

class Limits implements KeyLimits {
  private loaded: Promise<Box> | null = null;

  constructor(
    private readonly store: LimitStore,
    private readonly clock: Clock,
    private readonly runExists: (runId: string) => Promise<boolean>,
    private readonly config: KeyLimitsConfig,
  ) {}

  private box(): Promise<Box> {
    this.loaded ??= this.store.load().then((s) => ({ state: s ?? emptyLimits() }));
    return this.loaded;
  }

  private async commit(box: Box, next: LimitState): Promise<void> {
    if (next === box.state) return;
    box.state = next;
    await this.store.save(next);
    await this.store.setAlarm(nextAlarm(next));
  }

  async reserve(runId: string, idempotencyKey: string | null): Promise<ReserveOutcome> {
    const box = await this.box();
    const { state, outcome } = reserve(box.state, { runId, idempotencyKey, now: this.clock.now(), leaseMs: RESERVE_LEASE_MS, ...this.config });
    await this.commit(box, state);
    return outcome;
  }

  async confirm(runId: string): Promise<boolean> {
    const box = await this.box();
    const held = box.state.slots.some((s) => s.runId === runId && s.status === "reserved");
    if (held) await this.commit(box, confirm(box.state, runId, this.clock.now(), RUN_LEASE_MS));
    return held;
  }

  async release(runId: string): Promise<void> {
    const box = await this.box();
    await this.commit(box, release(box.state, runId));
  }

  async finish(runId: string): Promise<void> {
    const box = await this.box();
    await this.commit(box, finish(box.state, runId));
  }

  async alarm(): Promise<void> {
    const box = await this.box();
    for (const slot of expired(box.state, this.clock.now())) {
      const exists = await this.runExists(slot.runId);
      // The state may have changed while we asked the store: act only on the same lease.
      const live = box.state.slots.find((s) => s.runId === slot.runId);
      if (live === undefined || live.status !== slot.status || live.leaseUntil !== slot.leaseUntil) continue;
      await this.commit(box, settleExpired(box.state, live, exists, this.clock.now(), RUN_LEASE_MS));
    }
    await this.store.setAlarm(nextAlarm(box.state));
  }

  async quota(): Promise<Quota> {
    return quota((await this.box()).state, this.clock.now(), this.config.concurrentLimit, this.config.dailyLimit);
  }

  async admitNotification(id: string, dedupeKey: string | null, urgent: boolean): Promise<AdmitOutcome> {
    const box = await this.box();
    const { state, outcome } = admit(box.state.notify, { id, dedupeKey, urgent, now: this.clock.now() });
    await this.commit(box, { ...box.state, notify: state });
    return outcome;
  }

  async snapshot(): Promise<LimitState> {
    return (await this.box()).state;
  }
}

export const newKeyLimits = (store: LimitStore, clock: Clock, runExists: (runId: string) => Promise<boolean>, config: KeyLimitsConfig = DEFAULTS): KeyLimits =>
  new Limits(store, clock, runExists, config);

// ---- Durable Object protocol: JSON over fetch, parsed with zod on both sides. ----

export const LimitRequest = z.discriminatedUnion("op", [
  z.object({ op: z.literal("reserve"), runId: z.string().min(1), idempotencyKey: z.string().min(1).max(200).nullable() }),
  z.object({ op: z.literal("confirm"), runId: z.string().min(1) }),
  z.object({ op: z.literal("release"), runId: z.string().min(1) }),
  z.object({ op: z.literal("finish"), runId: z.string().min(1) }),
  z.object({ op: z.literal("quota") }),
  z.object({ op: z.literal("notify"), id: z.string().min(1), dedupeKey: z.string().min(1).max(200).nullable(), urgent: z.boolean() }),
]);
export type LimitRequest = z.infer<typeof LimitRequest>;

export const LimitResponse = z.union([
  z.object({ kind: z.literal("reserved") }),
  z.object({ kind: z.literal("duplicate"), runId: z.string() }),
  z.object({ kind: z.literal("concurrent_limit"), active: z.number().int() }),
  z.object({ kind: z.literal("daily_limit"), startedToday: z.number().int() }),
  z.object({ kind: z.literal("confirmed"), held: z.boolean() }),
  z.object({ kind: z.literal("ok") }),
  z.object({ kind: z.literal("quota"), runs_left_today: z.number().int(), concurrent_free: z.number().int() }),
  z.object({ kind: z.literal("new"), id: z.string() }),
  z.object({ kind: z.literal("merged"), id: z.string() }),
  z.object({ kind: z.literal("rate_limit"), limit: z.enum(["hourly", "urgent_hourly"]), retryAt: z.number() }),
]);
export type LimitResponse = z.infer<typeof LimitResponse>;

export const handleLimitRequest = async (limits: KeyLimits, body: unknown): Promise<LimitResponse | null> => {
  const req = LimitRequest.safeParse(body);
  if (!req.success) return null;
  const r = req.data;
  switch (r.op) {
    case "reserve":
      return limits.reserve(r.runId, r.idempotencyKey);
    case "confirm":
      return { kind: "confirmed", held: await limits.confirm(r.runId) };
    case "release":
      await limits.release(r.runId);
      return { kind: "ok" };
    case "finish":
      await limits.finish(r.runId);
      return { kind: "ok" };
    case "quota":
      return { kind: "quota", ...(await limits.quota()) };
    case "notify":
      return limits.admitNotification(r.id, r.dedupeKey, r.urgent);
  }
};

const STATE_KEY = "limits";
const StoredState = z.object({
  slots: z.array(z.object({ runId: z.string(), idempotencyKey: z.string().nullable(), status: z.enum(["reserved", "running"]), leaseUntil: z.number() })),
  keys: z.record(z.string(), z.string()),
  day: z.number().int(),
  startedToday: z.number().int(),
  // Older stored state has no notification part; it starts empty rather than resetting the run limits.
  notify: z
    .object({
      sent: z.array(z.object({ at: z.number(), urgent: z.boolean() })),
      dedupe: z.record(z.string(), z.object({ id: z.string(), until: z.number() })),
    })
    .default({ sent: [], dedupe: {} }),
});

export interface KeyLimitsEnv {
  DB: Parameters<typeof newRunRepository>[0];
}

export class KeyLimitsObject {
  private readonly limits: KeyLimits;

  constructor(ctx: DurableObjectState, env: KeyLimitsEnv) {
    const storage = ctx.storage;
    const store: LimitStore = {
      load: async () => {
        const parsed = StoredState.safeParse(await storage.get(STATE_KEY));
        return parsed.success ? parsed.data : undefined;
      },
      save: (s) => storage.put(STATE_KEY, s),
      setAlarm: (at) => (at === null ? storage.deleteAlarm() : storage.setAlarm(at)),
    };
    const runs = newRunRepository(env.DB);
    this.limits = newKeyLimits(store, systemClock, (id) => runs.exists(id));
  }

  async fetch(request: Request): Promise<Response> {
    const body: unknown = await request.json().catch(() => null);
    const out = await handleLimitRequest(this.limits, body);
    return out === null ? Response.json({ error: "invalid_input" }, { status: 400 }) : Response.json(out);
  }

  alarm(): Promise<void> {
    return this.limits.alarm();
  }
}
