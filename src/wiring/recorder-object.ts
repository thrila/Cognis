import type { DurableObjectState, R2Bucket, WebSocket as CfWebSocket } from "@cloudflare/workers-types";
import { z } from "zod";
import { seededRandom } from "../core/random.js";
import { idSchema, newId } from "../model/ids.js";
import { Bps, PoolId } from "../model/units.js";
import { systemClock } from "../platform/clock.js";
import { cryptoSeed } from "../platform/entropy.js";
import { sha256Bytes } from "../platform/hash.js";
import type { RecorderPool } from "../recorder/recorder.js";
import { finaliseTape } from "../recorder/finalise.js";
import { retryFinalise, stopRecording, type StopStore } from "../recorder/stop.js";
import { choosePools, POLL_MAX_POOLS, RecorderSession, type RestPort, type SessionConfig, type SessionDeps, type StreamHandlers, type StreamPort } from "../recorder/session.js";
import { newRecordingRepository } from "../repository/recording.js";
import { Bindings, buildServices, has, sqlDb } from "./services.js";

// The Recorder Durable Object: one for the whole app, holding the CoinGecko sockets of the tape
// being recorded. Every decision is in src/recorder/session.ts; this file supplies the real
// WebSocket, fetch, alarm and storage. The recording's config is kept in storage, so after an
// eviction the next alarm resumes the same tape (the missed seconds become a gap).

const STREAM_URL = "https://stream.coingecko.com/v1";
/** A Demo key works only on the public host, with its own header; it has no stream. */
const PLANS = {
  pro: { base: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key", source: "stream" },
  demo: { base: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key", source: "poll" },
} as const;
type Plan = keyof typeof PLANS;
const CONFIG_KEY = "recording";
/** A stopped tape whose last writes failed (D1 down or out of its daily writes): retried from the alarm. */
const FINALISE_KEY = "finalise";
const FINALISE_RETRY_MS = 15 * 60_000;
/** Shown by status, so an operator can tell which recorder code a deploy is running. */
const RECORDER_BUILD = "halt-first-1";
const Pending = z.object({ tapeId: idSchema("tape"), attempts: z.number().int().min(0), lastError: z.string() });

const Pool = z.object({
  pool: PoolId,
  network: z.string().min(1).max(40).default("solana"),
  baseDecimals: z.number().int().min(0).max(30),
  quoteDecimals: z.number().int().min(0).max(30),
  feeBps: Bps,
  quoteIsSol: z.boolean(),
  /** Recordings stored before names existed have none. */
  name: z.object({ base: z.string().min(1).max(100), quote: z.string().min(1).max(100), dex: z.string().min(1).max(100) }).optional(),
});

const Stored = z.object({
  tapeId: idSchema("tape"),
  name: z.string().min(1).max(100),
  startedAt: z.number().int().nonnegative(),
  monthlyBudgetTenths: z.string().regex(/^[0-9]{1,30}$/),
  pools: z.array(Pool).min(1).max(1_000),
  /** Recordings stored before polling existed used the stream. */
  source: z.enum(["stream", "poll"]).default("stream"),
});
type Stored = z.infer<typeof Stored>;

export const RecorderRequest = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("start"),
    name: z.string().min(1).max(100),
    /** Monthly credits the stream and REST calls may use (MN-TR-4). */
    budget_credits: z.number().int().positive().max(1_000_000_000),
    /** Pools to record; without them, the pool picker chooses from CoinGecko's top pools. */
    pools: z.array(Pool).min(1).max(1_000).optional(),
  }),
  z.object({ op: z.literal("status") }),
  z.object({ op: z.literal("stop") }),
]);

const configOf = (s: Stored): SessionConfig => ({
  tapeId: s.tapeId,
  name: s.name,
  startedAt: s.startedAt,
  monthlyBudgetTenths: BigInt(s.monthlyBudgetTenths),
  pools: s.pools,
  source: s.source,
});

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const SocketResponse = z.object({ webSocket: z.custom<CfWebSocket>(has("accept", "send", "close", "addEventListener"), "no WebSocket in the upgrade response") });

/** One outgoing WebSocket, opened through fetch with an Upgrade header so the key goes in a header. */
const streamPort = (key: string): StreamPort => ({
  open: async (h: StreamHandlers) => {
    const res: unknown = await fetch(STREAM_URL, { headers: { Upgrade: "websocket", "x-cg-pro-api-key": key } });
    const parsed = SocketResponse.safeParse(res);
    if (!parsed.success) throw new Error("stream refused the upgrade");
    const ws = parsed.data.webSocket;
    ws.accept();
    let open = true;
    const closed = (): void => {
      if (!open) return;
      open = false;
      h.closed();
    };
    ws.addEventListener("message", (e) => {
      if (typeof e.data === "string") h.message(e.data);
    });
    ws.addEventListener("close", closed);
    ws.addEventListener("error", closed);
    return {
      send: (text) => ws.send(text),
      close: () => {
        open = false;
        ws.close();
      },
    };
  },
});

const restPort = (key: string, plan: Plan): RestPort => ({
  get: async (path) => {
    const { base, header } = PLANS[plan];
    const res = await fetch(`${base}${path}`, { headers: { accept: "application/json", [header]: key } });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    const body: unknown = await res.json();
    return body;
  },
});

/**
 * Where the finaliser writes a finished tape. Without R2 the text is kept only long enough for
 * the finaliser's read-back check; the frames stay in D1, which replay then reads.
 */
const blobStore = (bucket: R2Bucket | undefined): SessionDeps["blobs"] => {
  if (bucket === undefined) {
    const kept = new Map<string, string>();
    return {
      put: (k, text) => Promise.resolve(void kept.set(k, text)),
      get: (k) => Promise.resolve(kept.get(k) ?? null),
    };
  }
  return {
    put: async (k, text) => {
      await bucket.put(k, text);
    },
    get: async (k) => {
      const obj = await bucket.get(k);
      return obj === null ? null : obj.text();
    },
  };
};

export class RecorderObject {
  private session: RecorderSession | null = null;
  private resumed = false;
  /** Every request and alarm runs after the previous one, so none sees another half done. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: unknown,
  ) {}

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private bindings(): Bindings {
    const parsed = Bindings.safeParse(this.env);
    if (!parsed.success) throw new Error(`recorder bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
    return parsed.data;
  }

  private deps(env: Bindings, key: string, config: SessionConfig): SessionDeps {
    const services = buildServices(env, null, (work) => this.ctx.waitUntil(work));
    return {
      config,
      repo: newRecordingRepository(sqlDb(env.DB)),
      stream: streamPort(key),
      rest: restPort(key, env.COINGECKO_PLAN),
      blobs: blobStore(env.TAPES),
      clock: systemClock,
      live: async (tape, frames, index) => {
        await services.watches.onTick(tape, frames, index);
      },
      log: (m) => console.log(`recorder: ${m}`),
    };
  }

  private stopStore(): StopStore {
    return {
      halt: async () => {
        await this.ctx.storage.delete(CONFIG_KEY);
        await this.ctx.storage.deleteAlarm();
      },
      pending: async (p) => {
        await this.ctx.storage.put(FINALISE_KEY, p);
        await this.ctx.storage.setAlarm(Date.now() + FINALISE_RETRY_MS);
      },
      cleared: async () => {
        await this.ctx.storage.delete(FINALISE_KEY);
      },
    };
  }

  /** Finishes a stopped tape whose last writes failed; tries again later while D1 refuses. */
  private async retryFinalise(): Promise<void> {
    const pending = Pending.safeParse(await this.ctx.storage.get(FINALISE_KEY));
    if (!pending.success) return;
    const env = this.bindings();
    const out = await retryFinalise(pending.data, (tapeId) => finaliseTape(newRecordingRepository(sqlDb(env.DB)), blobStore(env.TAPES), systemClock, tapeId), this.stopStore());
    if (out !== null) console.log(`recorder: finished ${pending.data.tapeId} on a retry: ${out.kind}`);
  }

  /** After an eviction, picks the stored recording back up. */
  private async resume(): Promise<void> {
    if (this.session !== null || this.resumed) return;
    this.resumed = true;
    const stored = Stored.safeParse(await this.ctx.storage.get(CONFIG_KEY));
    if (!stored.success) return;
    const env = this.bindings();
    if (env.COINGECKO_API_KEY === undefined) return;
    const s = await RecorderSession.begin(this.deps(env, env.COINGECKO_API_KEY, configOf(stored.data)));
    if (s === "done") {
      await this.ctx.storage.delete(CONFIG_KEY);
      return;
    }
    this.session = s;
  }

  async fetch(request: Request): Promise<Response> {
    const body: unknown = await request.json().catch(() => null);
    const req = RecorderRequest.safeParse(body);
    if (!req.success) return Response.json({ error: "invalid_input", issues: req.error.issues.map((i) => i.message) }, { status: 400 });
    const r = req.data;
    return this.serial(async () => {
      await this.resume();
      switch (r.op) {
        case "status": {
          const pending = Pending.safeParse(await this.ctx.storage.get(FINALISE_KEY));
          const finalising = pending.success ? { finalising: pending.data } : {};
          return Response.json(this.session === null ? { build: RECORDER_BUILD, recording: false, ...finalising } : { build: RECORDER_BUILD, recording: true, ...this.session.status() });
        }
        case "stop": {
          const s = this.session;
          if (s === null) {
            const pending = Pending.safeParse(await this.ctx.storage.get(FINALISE_KEY));
            return pending.success ? Response.json({ stopped: true, finalised: false, ...pending.data }, { status: 202 }) : Response.json({ error: "not_recording" }, { status: 409 });
          }
          // Halt first, then the tape's last writes (src/recorder/stop.ts): D1 can refuse them.
          this.session = null;
          const out = await stopRecording({ tapeId: s.status().tapeId, stop: () => s.stop() }, this.stopStore());
          if (out.kind === "finalised") return Response.json(out.result);
          console.log(`recorder: stopped ${out.pending.tapeId}; finishing it failed, retrying: ${out.pending.lastError}`);
          return Response.json({ stopped: true, finalised: false, ...out.pending, fix: "the tape is finished automatically once the database takes writes again" }, { status: 202 });
        }
        case "start": {
          if (this.session !== null) return Response.json({ error: "already_recording", tape: this.session.status().tapeId }, { status: 409 });
          const env = this.bindings();
          const key = env.COINGECKO_API_KEY;
          if (key === undefined) return Response.json({ error: "no_api_key", fix: "wrangler secret put COINGECKO_API_KEY" }, { status: 503 });
          const budget = BigInt(r.budget_credits) * 10n;
          const plan = env.COINGECKO_PLAN;
          const source = PLANS[plan].source;
          // Polling costs one call per pool per poll, and the Demo plan allows 30 a minute.
          if (source === "poll" && r.pools !== undefined && r.pools.length > POLL_MAX_POOLS)
            return Response.json({ error: "too_many_pools", fix: `a Demo key can poll at most ${String(POLL_MAX_POOLS)} pools` }, { status: 400 });
          let pools: RecorderPool[];
          if (r.pools === undefined) {
            const chosen = await choosePools(restPort(key, plan), budget, sha256Bytes).catch((e: unknown) => ({ error: errorText(e) }));
            if ("error" in chosen) return Response.json({ error: "pool_picker_failed", detail: chosen.error }, { status: 502 });
            pools = source === "poll" ? chosen.pools.slice(0, POLL_MAX_POOLS) : chosen.pools;
          } else pools = r.pools;
          const stored: Stored = { tapeId: newId("tape", seededRandom(cryptoSeed())), name: r.name, startedAt: systemClock.now(), monthlyBudgetTenths: budget.toString(), pools, source };
          await this.ctx.storage.put(CONFIG_KEY, stored);
          this.resumed = true;
          const s = await RecorderSession.begin(this.deps(env, key, configOf(stored)));
          if (s === "done") return Response.json({ error: "tape_done" }, { status: 409 });
          this.session = s;
          await this.ctx.storage.setAlarm(s.nextAlarmAt());
          return Response.json({ tape: stored.tapeId, pools: pools.map((p) => p.pool) }, { status: 201 });
        }
      }
    });
  }

  alarm(): Promise<void> {
    return this.serial(async () => {
      await this.resume();
      const s = this.session;
      if (s === null) {
        await this.retryFinalise();
        return;
      }
      try {
        await s.tick();
      } finally {
        await this.ctx.storage.setAlarm(s.nextAlarmAt());
      }
    });
  }
}
