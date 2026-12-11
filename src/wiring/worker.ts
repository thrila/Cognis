import type { D1Database, DurableObjectNamespace, ExecutionContext, MessageBatch, Queue, R2Bucket, ScheduledController } from "@cloudflare/workers-types";
import { z } from "zod";
import { newHttpApp } from "../controller/http.js";
import { seededRandom } from "../core/random.js";
import type { SqlDb } from "../dao/db.js";
import { LimitResponse, type LimitRequest } from "../do/key-limits.js";
import { systemClock } from "../platform/clock.js";
import { cryptoSeed, randomHex } from "../platform/entropy.js";
import { newDevnetAnchor, signerFromKeypairJson, type ChainAnchor, type Signer } from "../platform/solana.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newScenarioRepository, newStrategyRepository, newTapeRepository } from "../repository/catalog.js";
import { newRunRepository } from "../repository/runs.js";
import { newNotificationRepository } from "../repository/notifications.js";
import { newStudyRepository } from "../repository/studies.js";
import { newAuthService } from "../service/auth.js";
import { newCatalogService } from "../service/catalog.js";
import { newMarketService } from "../service/market.js";
import { newRunService, type RunSlots, type TapeBlobs } from "../service/runs.js";
import type { Services } from "../service/services.js";
import { newStudyService } from "../service/studies.js";
import { newWatchService } from "../service/watches.js";
import { newWatchRepository } from "../repository/watches.js";
import { newNotifyService, type DeliveryJob, type DeliveryQueue, type NotifyGate } from "../service/notify.js";
import { newDeliveryService, type DeliveryService } from "../service/delivery.js";
import { newTelegramSender, newWebhookSender, type FetchFn } from "../platform/senders.js";
import { idSchema } from "../model/ids.js";

// The one wiring point (victorique-architecture): bindings in, services out. Construction runs
// bottom-up (DAOs inside repositories, repositories into services); calls run top-down.

export { KeyLimitsObject as KeyLimits } from "../do/key-limits.js";

const has = (...methods: string[]) => (v: unknown) => typeof v === "object" && v !== null && methods.every((m) => m in v);

const Bindings = z.object({
  DB: z.custom<D1Database>(has("prepare", "batch"), "DB binding (D1) missing"),
  TAPES: z.custom<R2Bucket>(has("get", "put"), "TAPES binding (R2) missing"),
  KEY_LIMITS: z.custom<DurableObjectNamespace>(has("idFromName", "get"), "KEY_LIMITS binding (Durable Object) missing"),
  /** Solana CLI keypair JSON (secret). Without it, runs are not anchored. */
  DEVNET_KEYPAIR: z.string().optional(),
  /** "1" only in local development: POST /api/v1/auth/dev hands out keys without a wallet. */
  DEV_SIGNUP: z.string().optional(),
  /** Cognis's public host: the only host agent notifications may link to (MN-NT-4). */
  PUBLIC_HOST: z.string().min(1).default("cognis.workers.dev"),
  /** Notification deliveries. Without it, the cron sweeper still delivers. */
  /** Telegram bot token (secret). Without it, Telegram deliveries fail and are recorded as such. */
  TELEGRAM_BOT_TOKEN: z.string().min(20).optional(),
  /** Secret token set on the Telegram bot webhook. */
  TELEGRAM_WEBHOOK_SECRET: z.string().min(16).optional(),
  NOTIFY_QUEUE: z.custom<Queue<DeliveryJob>>(has("send", "sendBatch"), "NOTIFY_QUEUE binding (Queue) missing").optional(),
});
type Bindings = z.infer<typeof Bindings>;

// Compile-time proof that D1 satisfies the interface the DAOs code to.
const sqlDb = (db: D1Database): SqlDb => db;

const runSlots = (ns: DurableObjectNamespace): RunSlots => {
  const call = async (keyId: string, req: LimitRequest): Promise<LimitResponse> => {
    const stub = ns.get(ns.idFromName(keyId));
    const res = await stub.fetch("https://key-limits/", { method: "POST", body: JSON.stringify(req) });
    return LimitResponse.parse(await res.json());
  };
  return {
    reserve: async (keyId, runId, idempotencyKey) => {
      const r = await call(keyId, { op: "reserve", runId, idempotencyKey });
      switch (r.kind) {
        case "reserved":
        case "duplicate":
        case "concurrent_limit":
        case "daily_limit":
          return r;
        case "confirmed":
        case "ok":
        case "quota":
        case "new":
        case "merged":
        case "rate_limit":
          throw new Error("KeyLimits answered reserve with " + r.kind);
      }
    },
    confirm: async (keyId, runId) => {
      const r = await call(keyId, { op: "confirm", runId });
      return r.kind === "confirmed" && r.held;
    },
    release: async (keyId, runId) => {
      await call(keyId, { op: "release", runId });
    },
    finish: async (keyId, runId) => {
      await call(keyId, { op: "finish", runId });
    },
    quota: async (keyId) => {
      const r = await call(keyId, { op: "quota" });
      if (r.kind !== "quota") throw new Error("KeyLimits answered quota with " + r.kind);
      return { runs_left_today: r.runs_left_today, concurrent_free: r.concurrent_free };
    },
  };
};

const notifyGate = (ns: DurableObjectNamespace): NotifyGate => ({
  admit: async (keyId, id, dedupeKey, urgent) => {
    const stub = ns.get(ns.idFromName(keyId));
    const res = await stub.fetch("https://key-limits/", { method: "POST", body: JSON.stringify({ op: "notify", id, dedupeKey, urgent }) });
    const r = LimitResponse.parse(await res.json());
    switch (r.kind) {
      case "new":
      case "merged":
      case "rate_limit":
        return r;
      case "reserved":
      case "duplicate":
      case "concurrent_limit":
      case "daily_limit":
      case "confirmed":
      case "ok":
      case "quota":
        throw new Error("KeyLimits answered notify with " + r.kind);
    }
  },
});

const deliveryQueue = (q: Queue<DeliveryJob> | undefined): DeliveryQueue | null =>
  q === undefined
    ? null
    : {
        send: async (jobs) => {
          await q.sendBatch(jobs.map((body) => ({ body })));
        },
      };

const tapeBlobs = (bucket: R2Bucket): TapeBlobs => ({
  get: async (key) => {
    const obj = await bucket.get(key);
    return obj === null ? null : obj.text();
  },
});

// Importing the key is async; do it once per isolate. The text itself is never logged (MN-SOL-4).
let signer: { source: string; signer: Promise<Signer | null> } | null = null;
const anchorFor = async (keypair: string | undefined): Promise<ChainAnchor | null> => {
  if (keypair === undefined || keypair === "") return null;
  if (signer?.source !== keypair) signer = { source: keypair, signer: signerFromKeypairJson(keypair) };
  const s = await signer.signer;
  if (s === null) {
    console.error("DEVNET_KEYPAIR is set but is not a 64-byte keypair; runs will not be anchored");
    return null;
  }
  return newDevnetAnchor(s, (url, init) => fetch(url, init));
};

export function buildServices(env: Bindings, anchor: ChainAnchor | null, background: (work: Promise<unknown>) => void): Services {
  const db = sqlDb(env.DB);
  const clock = systemClock;
  const random = () => seededRandom(cryptoSeed());

  const accounts = newAccountRepository(db);
  const strategies = newStrategyRepository(db);
  const scenarios = newScenarioRepository(db);
  const tapes = newTapeRepository(db);
  const runs = newRunRepository(db);

  const auth = newAuthService(accounts, clock, random, () => randomHex(24), env.DEV_SIGNUP === "1");
  const catalog = newCatalogService(strategies, scenarios, clock, random);
  const market = newMarketService(tapes);
  const runService = newRunService({ runs, tapes, blobs: tapeBlobs(env.TAPES), catalog, slots: runSlots(env.KEY_LIMITS), clock, random, anchor, background });
  const watchRepo = newWatchRepository(db);
  const notify = newNotifyService({ notifications: newNotificationRepository(db), watches: watchRepo, gate: notifyGate(env.KEY_LIMITS), queue: deliveryQueue(env.NOTIFY_QUEUE), clock, random, ownHost: env.PUBLIC_HOST, telegramSecret: env.TELEGRAM_WEBHOOK_SECRET ?? null });
  const studies = newStudyService({ studies: newStudyRepository(db), tapes, catalog, runs: runService, clock, random, notify });
  const watches = newWatchService({ watches: watchRepo, notify, clock, random });
  return { auth, catalog, market, runs: runService, studies, notify, watches };
}

// Services are cheap objects over the bindings; build them per request so each gets the
// request's waitUntil.
const servicesFor = async (env: unknown, background: (work: Promise<unknown>) => void): Promise<Services> => {
  const parsed = Bindings.safeParse(env);
  if (!parsed.success) throw new Error(`worker bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  return buildServices(parsed.data, await anchorFor(parsed.data.DEVNET_KEYPAIR), background);
};

const app = newHttpApp(servicesFor);

const deliveryFor = (env: unknown): DeliveryService => {
  const parsed = Bindings.safeParse(env);
  if (!parsed.success) throw new Error(`worker bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const e = parsed.data;
  const fetchFn: FetchFn = async (url, init) => {
    const res = await fetch(url, init);
    return { ok: res.ok, status: res.status };
  };
  const now = () => systemClock.now();
  const senders = { webhook: newWebhookSender(fetchFn, now), ...(e.TELEGRAM_BOT_TOKEN === undefined ? {} : { telegram: newTelegramSender(e.TELEGRAM_BOT_TOKEN, fetchFn, now) }) };
  return newDeliveryService({ notifications: newNotificationRepository(sqlDb(e.DB)), senders, queue: deliveryQueue(e.NOTIFY_QUEUE), clock: systemClock });
};

const QueueJob = z.object({ notification_id: idSchema("ntf"), channel: z.enum(["telegram", "webhook"]) });

export default {
  fetch(request: Request, env: unknown, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  // Notification deliveries. Queues deliver at least once; the fenced claim makes a second
  // delivery of a sent message impossible (MN-NT-2).
  async queue(batch: MessageBatch<unknown>, env: unknown): Promise<void> {
    const delivery = deliveryFor(env);
    const worker = `q-${randomHex(6)}`;
    for (const msg of batch.messages) {
      const job = QueueJob.safeParse(msg.body);
      if (!job.success) {
        msg.ack();
        continue;
      }
      const out = await delivery.deliver(job.data, worker);
      if (out.kind === "retry") msg.retry({ delaySeconds: Math.max(1, Math.ceil(out.afterMs / 1000)) });
      else msg.ack();
    }
  },

  // Every minute: anything pending and due, or claimed by a worker that died, goes back to the
  // queue, so a notification survives a lost queue message (MN-NT-1).
  async scheduled(_controller: ScheduledController, env: unknown, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(deliveryFor(env).sweep(`cron-${randomHex(6)}`));
    return Promise.resolve();
  },
};
