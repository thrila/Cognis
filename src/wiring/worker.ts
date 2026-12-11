import type { D1Database, DurableObjectNamespace, ExecutionContext, R2Bucket } from "@cloudflare/workers-types";
import { z } from "zod";
import { newHttpApp } from "../controller/http.js";
import { seededRandom } from "../core/random.js";
import type { SqlDb } from "../dao/db.js";
import { LimitResponse, type LimitRequest } from "../do/key-limits.js";
import { systemClock } from "../platform/clock.js";
import { cryptoSeed, randomHex } from "../platform/entropy.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newScenarioRepository, newStrategyRepository, newTapeRepository } from "../repository/catalog.js";
import { newRunRepository } from "../repository/runs.js";
import { newAuthService } from "../service/auth.js";
import { newCatalogService } from "../service/catalog.js";
import { newMarketService } from "../service/market.js";
import { newRunService, type RunSlots, type TapeBlobs } from "../service/runs.js";
import type { Services } from "../service/services.js";

// The one wiring point (victorique-architecture): bindings in, services out. Construction runs
// bottom-up (DAOs inside repositories, repositories into services); calls run top-down.

export { KeyLimitsObject as KeyLimits } from "../do/key-limits.js";

const has = (...methods: string[]) => (v: unknown) => typeof v === "object" && v !== null && methods.every((m) => m in v);

const Bindings = z.object({
  DB: z.custom<D1Database>(has("prepare", "batch"), "DB binding (D1) missing"),
  TAPES: z.custom<R2Bucket>(has("get", "put"), "TAPES binding (R2) missing"),
  KEY_LIMITS: z.custom<DurableObjectNamespace>(has("idFromName", "get"), "KEY_LIMITS binding (Durable Object) missing"),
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
      if (r.kind === "confirmed" || r.kind === "ok") throw new Error("KeyLimits answered reserve with " + r.kind);
      return r;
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
  };
};

const tapeBlobs = (bucket: R2Bucket): TapeBlobs => ({
  get: async (key) => {
    const obj = await bucket.get(key);
    return obj === null ? null : obj.text();
  },
});

export function buildServices(env: Bindings): Services {
  const db = sqlDb(env.DB);
  const clock = systemClock;
  const random = () => seededRandom(cryptoSeed());

  const accounts = newAccountRepository(db);
  const strategies = newStrategyRepository(db);
  const scenarios = newScenarioRepository(db);
  const tapes = newTapeRepository(db);
  const runs = newRunRepository(db);

  const auth = newAuthService(accounts, clock, random, () => randomHex(24));
  const catalog = newCatalogService(strategies, scenarios, clock, random);
  const market = newMarketService(tapes);
  const runService = newRunService(runs, tapes, tapeBlobs(env.TAPES), catalog, runSlots(env.KEY_LIMITS), clock, random);
  return { auth, catalog, market, runs: runService };
}

const cache = new WeakMap<object, Services>();

const servicesFor = (env: unknown): Services => {
  if (typeof env === "object" && env !== null) {
    const hit = cache.get(env);
    if (hit !== undefined) return hit;
  }
  const parsed = Bindings.safeParse(env);
  if (!parsed.success) throw new Error(`worker bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const built = buildServices(parsed.data);
  if (typeof env === "object" && env !== null) cache.set(env, built);
  return built;
};

const app = newHttpApp(servicesFor);

export default {
  fetch(request: Request, env: unknown, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
};
