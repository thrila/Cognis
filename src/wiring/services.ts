import { AlertService } from "../service/alerts.js";
import { LifecycleService } from "../service/lifecycle.js";
import { AgentRepository } from "../repository/agents.js";
import { AgentService } from "../service/agents.js";
import { GrowthRepository } from "../repository/growth.js";
import { GrowthService, staffFrom } from "../service/growth.js";
import { PushService } from "../service/push.js";
import { AlertRepository } from "../repository/alerts.js";
import { PushDeviceRepository } from "../repository/push-devices.js";
import { newPushSender, type PushFetch, type VapidKeys } from "../platform/web-push.js";
import type { D1Database, DurableObjectNamespace, Fetcher, Queue, R2Bucket, RateLimit } from "@cloudflare/workers-types";
import { z } from "zod";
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
import { AssetList, AssetService } from "../service/assets.js";
import { AssetRepository } from "../repository/assets.js";
import { newOAuthService } from "../service/oauth.js";
import { newPrivyTokens, type PrivyTokens } from "../platform/privy.js";
import { githubProvider, googleProvider, type Fetch } from "../platform/oauth.js";
import { newCatalogService } from "../service/catalog.js";
import { ScenarioService } from "../service/scenarios.js";
import { EvidenceService } from "../service/evidence.js";
import { HistoryService } from "../service/history.js";
import { SetupService } from "../service/setups.js";
import { CopyService } from "../service/copies.js";
import { HedgeService } from "../service/hedges.js";
import { HedgeRepository } from "../repository/hedges.js";
import { CopyRepository } from "../repository/copies.js";
import { StreamService } from "../service/stream.js";
import { StrategyLogService } from "../service/strategy-log.js";
import { StrategyLogRepository } from "../repository/strategy-log.js";
import { newMarketService } from "../service/market.js";
import { PoolSignalService } from "../service/pool-signals.js";
import { newMeteora } from "../platform/meteora.js";
import { poolAdaptersFor } from "../platform/pool-adapters.js";
import { newRaydium } from "../platform/raydium.js";
import { garudaXmasPromo } from "../model/promos.js";
import { PromoService, PromoDate } from "../service/promos.js";
import { ProfileService } from "../service/profile.js";
import { PortfolioService } from "../service/portfolio.js";
import { ProfileRepository } from "../repository/profiles.js";
import { CurveRepository } from "../repository/curves.js";
import { PeopleService } from "../service/people.js";
import { ShareService } from "../service/shares.js";
import type { PoolFetch } from "../platform/pool-feed.js";
import { newRunService, type RunSlots, type TapeBlobs } from "../service/runs.js";
import type { Services } from "../service/services.js";
import { ExecutionService, newAccountReads, newMarketData } from "../service/execution.js";
import { Executor } from "../service/executor.js";
import { ExecutionRepository } from "../repository/execution.js";
import { newPhoenix, phoenixFirst, withPhoenix } from "../platform/phoenix.js";
import { venueRegistryFor } from "../platform/venue-adapters.js";
import { newGaruda, type VenueFetch } from "../platform/garuda.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { MarketStore, newSpare } from "../service/market-store.js";
import { sharedCandles } from "../service/shared-candles.js";
import { ListingService } from "../service/listings.js";
import { ListingRepository } from "../repository/listings.js";
import { newPaymentReader, type RpcFetch } from "../platform/solana-pay.js";
import { newChainReader, newWalletReader, newJupiter, newTokenSearch, type SwapFetch } from "../platform/jupiter.js";
import { HuntRepository } from "../repository/hunts.js";
import { HuntService, TokenLists } from "../service/hunts.js";
import { newVault, type Vault } from "../platform/vault.js";
import { newStudyService } from "../service/studies.js";
import { newWatchService } from "../service/watches.js";
import { newWatchRepository } from "../repository/watches.js";
import { newNotifyService, type DeliveryJob, type DeliveryQueue, type NotifyGate } from "../service/notify.js";
import { newDeliveryService, type DeliveryService } from "../service/delivery.js";
import { newTelegramSender, newWebhookSender, type FetchFn } from "../platform/senders.js";

// The one wiring point (victorique-architecture): bindings in, services out. Construction runs
// bottom-up (DAOs inside repositories, repositories into services); calls run top-down. Shared
// by the Worker's handlers and the Durable Objects that need services.


export const has = (...methods: string[]) => (v: unknown) => typeof v === "object" && v !== null && methods.every((m) => m in v);

export const Bindings = z.object({
  DB: z.custom<D1Database>(has("prepare", "batch"), "DB binding (D1) missing"),
  /** Finished tapes. Optional: without R2, replay reads a finished tape's frames from D1. */
  TAPES: z.custom<R2Bucket>(has("get", "put"), "TAPES binding (R2) missing").optional(),
  KEY_LIMITS: z.custom<DurableObjectNamespace>(has("idFromName", "get"), "KEY_LIMITS binding (Durable Object) missing"),
  /** Solana CLI keypair JSON (secret). Without it, runs are not anchored. */
  DEVNET_KEYPAIR: z.string().optional(),
  /** Devnet JSON-RPC endpoint for anchoring; the public one blocks some networks. */
  DEVNET_RPC_URL: z.url({ protocol: /^https$/ }).optional(),
  /** "1" only in local development: POST /api/v1/auth/dev hands out keys without a wallet. */
  DEV_SIGNUP: z.string().optional(),
  /** Cognis's public host: the only host agent notifications may link to (MN-NT-4). */
  PUBLIC_HOST: z.string().min(1).default("cognis.workers.dev"),
  /** Telegram bot token (secret). Without it, Telegram deliveries fail and are recorded as such. */
  TELEGRAM_BOT_TOKEN: z.string().min(20).optional(),
  /** Secret token set on the Telegram bot webhook. */
  TELEGRAM_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** This server's push key pair, base64url (the private half is a secret): scripts/push-keys.mjs. Without both, push is off. */
  VAPID_PUBLIC_KEY: z.string().regex(/^[A-Za-z0-9_-]{87}$/, "VAPID_PUBLIC_KEY must be 65 bytes as base64url").optional(),
  VAPID_PRIVATE_KEY: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "VAPID_PRIVATE_KEY must be 32 bytes as base64url").optional(),
  /** Notification deliveries. Without it, the cron sweeper still delivers. */
  NOTIFY_QUEUE: z.custom<Queue<DeliveryJob>>(has("send", "sendBatch"), "NOTIFY_QUEUE binding (Queue) missing").optional(),
  /** The tape recorder: one object for the whole app. */
  RECORDER: z.custom<DurableObjectNamespace>(has("idFromName", "get"), "RECORDER binding (Durable Object) missing").optional(),
  /** CoinGecko Pro API key (secret). Never logged. Without it, the recorder cannot start. */
  COINGECKO_API_KEY: z.string().min(10).optional(),
  /** "demo" for a free Demo key: REST on api.coingecko.com, trades polled (no stream). */
  COINGECKO_PLAN: z.enum(["demo", "pro"]).default("pro"),
  /** GitHub OAuth app (the secret is a secret). Without both, GitHub sign-in is off. */
  GITHUB_CLIENT_ID: z.string().min(10).max(100).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(20).max(100).optional(),
  /** Google OAuth client (the secret is a secret). Without both, Google sign-in is off. */
  GOOGLE_CLIENT_ID: z.string().min(10).max(200).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(10).max(100).optional(),
  /** Privy's public app id. Without it, Privy sign-in is off. Its secret is never needed. */
  PRIVY_APP_ID: z.string().regex(/^[a-z0-9]{20,40}$/).optional(),
  /** Bearer token for POST /admin/recorder (secret). Without it, the route is closed. */
  RECORDER_ADMIN_TOKEN: z.string().min(32).optional(),
  /** Sign-in requests one address may make a minute. Without it, there is no limit. */
  AUTH_LIMIT: z.custom<RateLimit>(has("limit"), "AUTH_LIMIT binding (rate limit) missing").optional(),
  /** All requests one address, or one agent's key, may make a minute. */
  API_LIMIT: z.custom<RateLimit>(has("limit"), "API_LIMIT binding (rate limit) missing").optional(),
  /** The deployment executor: one object for the whole app. */
  EXECUTOR: z.custom<DurableObjectNamespace>(has("idFromName", "get"), "EXECUTOR binding (Durable Object) missing").optional(),
  /** 32 random bytes as hex (secret): seals venue keys. Without it, only paper deployments run. */
  VENUE_KEY_SECRET: z.string().regex(/^[0-9a-f]{64}$/i, "VENUE_KEY_SECRET must be 64 hex characters").optional(),
  /** The web app's built files; the chat card is one of them. */
  ASSETS: z.custom<Fetcher>(has("fetch"), "ASSETS binding missing").optional(),
  /** Solana mainnet JSON-RPC: reads payments and trades, and passes on trades their owner signed. */
  SOLANA_RPC_URL: z.url({ protocol: /^https$/ }).optional(),
  /** "1" lets authors sell access to leaderboard strategies. Also needs SOLANA_RPC_URL. */
  SELL_STRATEGIES: z.string().optional(),
  /** "1" opens live pump.fun hunts, signed in the user's own wallet. Also needs SOLANA_RPC_URL. */
  PUMP_LIVE: z.string().optional(),
  /** Jupiter API key (secret). Without it the free tier is used. */
  JUPITER_API_KEY: z.string().min(10).max(200).optional(),
  /** Cognis's own Garuda referral code. Without it there is no referral link and no sign-up step. */
  GARUDA_REF_CODE: z.string().regex(/^[A-Z0-9]{4,16}$/, "GARUDA_REF_CODE is 4 to 16 capitals and digits").optional(),
  /** "1" turns on the prepared Garuda Christmas promo callout (off by default; owner confirms copy and dates). */
  PROMO_GARUDA_XMAS: z.string().optional(),
  /** Optional UTC ISO overrides for the callout's window; unset uses the prepared window. */
  PROMO_GARUDA_XMAS_START: PromoDate.optional(),
  PROMO_GARUDA_XMAS_END: PromoDate.optional(),
  /** Comma-separated user ids that may read the growth numbers. Without it, nobody can. */
  STAFF_USERS: z.string().max(2_000).optional(),
});
export type Bindings = z.infer<typeof Bindings>;

// Compile-time proof that D1 satisfies the interface the DAOs code to.
export const sqlDb = (db: D1Database): SqlDb => db;

const vapidOf = (e: Bindings): VapidKeys | null => (e.VAPID_PUBLIC_KEY === undefined || e.VAPID_PRIVATE_KEY === undefined ? null : { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY, subject: `https://${e.PUBLIC_HOST}` });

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

/** No R2: every lookup misses, so replay pages the tape's frames from D1 (MN-TR-1 keeps them). */
const NO_BLOBS: TapeBlobs = { get: () => Promise.resolve(null) };

const tapeBlobs = (bucket: R2Bucket): TapeBlobs => ({
  get: async (key) => {
    const obj = await bucket.get(key);
    return obj === null ? null : obj.text();
  },
});

// Importing the key is async; do it once per isolate. The text itself is never logged (MN-SOL-4).
let signer: { source: string; signer: Promise<Signer | null> } | null = null;
const anchorFor = async (keypair: string | undefined, rpcUrl: string | undefined): Promise<ChainAnchor | null> => {
  if (keypair === undefined || keypair === "") return null;
  if (signer?.source !== keypair) signer = { source: keypair, signer: signerFromKeypairJson(keypair) };
  const s = await signer.signer;
  if (s === null) {
    console.error("DEVNET_KEYPAIR is set but is not a 64-byte keypair; runs will not be anchored");
    return null;
  }
  return newDevnetAnchor(s, (url, init) => fetch(url, init), rpcUrl);
};

const venueFetch: VenueFetch = (url, init) => fetch(url, init);
const phoenix = newPhoenix(venueFetch);
const garuda = withPhoenix(newGaruda(venueFetch), phoenix);
/** Garuda's public prices and rules, kept for every request this isolate serves. */
const marketData = newMarketData(garuda, systemClock);

const accountReads = newAccountReads(systemClock);
/** Stored history comes from Phoenix, so of Garuda's thirty requests a minute most are the executor's. */
const spare = newSpare(systemClock, 8);
/** Charts and backtests share the newest bars, and ask for them at most ten times a minute. */
const newest = sharedCandles(garuda, systemClock, newSpare(systemClock, 10));
export const marketStoreFor = (env: Bindings): MarketStore => new MarketStore(new MarketStoreDao(sqlDb(env.DB)), marketData, phoenixFirst(garuda, phoenix), systemClock, spare, newest);

const swapFetch: SwapFetch = (url, init) => fetch(url, init);
/** Jupiter's free tier takes about five requests in ten seconds. A refusal is retried on a later step. */
const swapSpare = newSpare(systemClock, 4, 10_000);
/** The token lists, kept for every request this isolate serves. */
let hunting: { key: string | null; feed: ReturnType<typeof newJupiter>; lists: TokenLists } | null = null;
const pumpLive = (env: Bindings): boolean => env.PUMP_LIVE === "1" && env.SOLANA_RPC_URL !== undefined;
function huntsFor(env: Bindings, notify: Services["notify"], random: () => ReturnType<typeof seededRandom>, wake: () => void): HuntService {
  const key = env.JUPITER_API_KEY ?? null;
  if (hunting === null || hunting.key !== key) {
    const feed = newJupiter(swapFetch, key, swapSpare);
    hunting = { key, feed, lists: new TokenLists(feed, systemClock) };
  }
  const chain = pumpLive(env) && env.SOLANA_RPC_URL !== undefined ? newChainReader(env.SOLANA_RPC_URL, swapFetch) : null;
  return new HuntService({ repo: new HuntRepository(sqlDb(env.DB)), feed: hunting.feed, lists: hunting.lists, chain, wallets: env.SOLANA_RPC_URL === undefined ? null : newWalletReader(env.SOLANA_RPC_URL, swapFetch), clock: systemClock, random, notify, wake });
}

/** Privy's keys are kept for every request this isolate serves. */
let privy: PrivyTokens | null = null;
const privyFor = (appId: string, web: Fetch): PrivyTokens => {
  if (privy?.appId !== appId) privy = newPrivyTokens(appId, web);
  return privy;
};

/** Searching tokens has its own small share of Jupiter's free tier, so browsing never starves a running hunt. */
const searchSpare = newSpare(systemClock, 2, 10_000);
const assetList = new AssetList(phoenix, systemClock);

const rpcFetch: RpcFetch = (url, init) => fetch(url, init);

/** The built card page. The asset server answers an unknown path with the app's own page, so look for the card's mark. */
const cardFrom = (assets: Fetcher | undefined) => async (): Promise<string | null> => {
  if (assets === undefined) return null;
  const res = await assets.fetch("https://assets/card");
  const html = await res.text();
  return res.ok && html.includes('name="cognis-card"') ? html : null;
};

// Importing the sealing key is async; once per isolate, like the signer above.
let vault: { source: string; vault: Vault | null } | null = null;
const vaultFor = async (secret: string | undefined): Promise<Vault | null> => {
  if (secret === undefined) return null;
  if (vault?.source !== secret) vault = { source: secret, vault: await newVault(secret) };
  return vault.vault;
};

/** Wakes the executor object. A lost wake is made up for by the next minute's cron. */
export const wakeExecutor = async (env: Bindings): Promise<void> => {
  if (env.EXECUTOR === undefined) return;
  await env.EXECUTOR.get(env.EXECUTOR.idFromName("executor")).fetch("https://executor/", { method: "POST" });
};

export async function buildExecutor(env: Bindings, background: (work: Promise<unknown>) => void): Promise<{ executor: Executor; hunts: HuntService; copies: CopyService; hedges: HedgeService }> {
  const services = buildServices(env, null, background);
  const executor = new Executor({
    repo: new ExecutionRepository(sqlDb(env.DB)),
    venue: garuda,
    data: newMarketData(garuda, systemClock, true),
    store: marketStoreFor(env),
    vault: await vaultFor(env.VENUE_KEY_SECRET),
    clock: systemClock,
    random: () => seededRandom(cryptoSeed()),
    notify: services.notify,
    token: () => randomHex(16),
    depth: (symbol) => phoenix.depth(symbol),
    hedges: services.hedges.carriedBy,
  });
  return { executor, hunts: services.hunts, copies: services.copies, hedges: services.hedges };
}

export function buildServices(env: Bindings, anchor: ChainAnchor | null, background: (work: Promise<unknown>) => void, sealer: Vault | null = null): Services {
  const db = sqlDb(env.DB);
  const clock = systemClock;
  const random = () => seededRandom(cryptoSeed());

  const accounts = newAccountRepository(db);
  const strategies = newStrategyRepository(db);
  const scenarios = newScenarioRepository(db);
  const tapes = newTapeRepository(db);
  const runs = newRunRepository(db);

  const auth = newAuthService(accounts, clock, random, () => randomHex(24), env.DEV_SIGNUP === "1");
  const web: Fetch = (url, init) => fetch(url, init);
  const oauth = newOAuthService(
    {
      ...(env.GITHUB_CLIENT_ID !== undefined && env.GITHUB_CLIENT_SECRET !== undefined ? { github: githubProvider({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }, web) } : {}),
      ...(env.GOOGLE_CLIENT_ID !== undefined && env.GOOGLE_CLIENT_SECRET !== undefined ? { google: googleProvider({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }, web) } : {}),
    },
    accounts,
    auth,
    clock,
    random,
    (m) => console.log(m),
    env.PRIVY_APP_ID === undefined ? null : privyFor(env.PRIVY_APP_ID, web),
  );
  const catalog = newCatalogService(strategies, scenarios, clock, random);
  const market = newMarketService(tapes);
  const runService = newRunService({ runs, tapes, blobs: env.TAPES === undefined ? NO_BLOBS : tapeBlobs(env.TAPES), catalog, slots: runSlots(env.KEY_LIMITS), clock, random, anchor, background });
  const watchRepo = newWatchRepository(db);
  const alertRepo = new AlertRepository(db);
  const notify = newNotifyService({ notifications: newNotificationRepository(db), watches: watchRepo, alerts: alertRepo, gate: notifyGate(env.KEY_LIMITS), queue: deliveryQueue(env.NOTIFY_QUEUE), clock, random, ownHost: env.PUBLIC_HOST, telegramSecret: env.TELEGRAM_WEBHOOK_SECRET ?? null });
  const store = marketStoreFor(env);
  const alerts = new AlertService({ alerts: alertRepo, store, notify, clock, random });
  const push = new PushService({ devices: new PushDeviceRepository(db), clock, publicKey: vapidOf(env)?.publicKey ?? null });
  const studies = newStudyService({ studies: newStudyRepository(db), tapes, catalog, runs: runService, clock, random, notify });
  const watches = newWatchService({ watches: watchRepo, notify, clock, random });
  const executionRepo = new ExecutionRepository(db);
  const execution = new ExecutionService({
    venueAdapters: venueRegistryFor(garuda, phoenix),
    repo: executionRepo,
    venue: garuda,
    data: marketData,
    store: marketStoreFor(env),
    vault: sealer,
    reads: accountReads,
    clock,
    random,
    notify,
    refCode: env.GARUDA_REF_CODE ?? null,
    pumpLive: pumpLive(env),
    wake: () => background(wakeExecutor(env)),
  });
  const listings = new ListingService({
    listings: new ListingRepository(db),
    execution: executionRepo,
    runner: execution,
    payments: env.SELL_STRATEGIES !== "1" || env.SOLANA_RPC_URL === undefined ? null : newPaymentReader(env.SOLANA_RPC_URL, rpcFetch),
    clock,
    random,
    bytes: () => crypto.getRandomValues(new Uint8Array(32)),
  });
  const assetRepo = new AssetRepository(db);
  const assets = new AssetService({ repo: assetRepo, phoenix, tokens: newTokenSearch(swapFetch, env.JUPITER_API_KEY ?? null, searchSpare), traded: async () => new Set((await store.markets()).value.map((m) => m.symbol)), clock }, assetList);
  const poolFetch: PoolFetch = (url, init) => fetch(url, init);
  const poolSignals = new PoolSignalService({ adapters: poolAdaptersFor(newMeteora(poolFetch), newRaydium(poolFetch)), clock });
  const promos = new PromoService({
    clock,
    entries: [garudaXmasPromo()],
    configs: [{ id: "garuda-xmas-2026", enabled: env.PROMO_GARUDA_XMAS === "1", startsAt: env.PROMO_GARUDA_XMAS_START ?? null, endsAt: env.PROMO_GARUDA_XMAS_END ?? null }],
  });
  const hunts = huntsFor(env, notify, random, () => background(wakeExecutor(env)));
  const copies = new CopyService({ repo: new CopyRepository(db), phoenix, data: marketData, hunts, clock, random, notify, wake: () => background(wakeExecutor(env)) });
  const hedges = new HedgeService({ repo: new HedgeRepository(db), data: marketData, store, funding: async (symbol) => (await phoenix.depth(symbol)).fundingEightHourPct, clock, random, notify, wake: () => background(wakeExecutor(env)) });
  const profile = new ProfileService({ repo: new ProfileRepository(db), clock });
  const portfolio = new PortfolioService({ deployments: execution, hunts, assets: assetRepo, connections: executionRepo, curves: new CurveRepository(db), clock });
  const people = new PeopleService({ profiles: profile, portfolio });
  const evidence = new EvidenceService(execution, store);
  return { hedges, setups: new SetupService(execution), scenarios: new ScenarioService(execution, catalog), evidence, history: new HistoryService(executionRepo.playbooks, evidence), logs: new StrategyLogService(new StrategyLogRepository(db), clock), copies, stream: new StreamService(new StrategyLogRepository(db)), poolSignals, promos, profile, portfolio, people, assets, auth, oauth, catalog, market, runs: runService, studies, notify, watches, alerts, push, agents: new AgentService({ agents: new AgentRepository(db), clock }), growth: new GrowthService({ growth: new GrowthRepository(db), clock, staff: staffFrom(env.STAFF_USERS) }), lifecycle: new LifecycleService(execution), execution, listings, hunts, card: cardFrom(env.ASSETS), home: `https://${env.PUBLIC_HOST}` };
}

// Services are cheap objects over the bindings; build them per request so each gets the
// request's waitUntil.
/** What the pictures of shared links are made from: only what the pages show signed out (MN-SH-1). */
export async function sharesFor(env: unknown, wordmark: string): Promise<ShareService> {
  const { people, listings, execution } = await servicesFor(env, () => undefined);
  return new ShareService(
    {
      person: (handle) => people.page(handle),
      face: (handle) => people.picture(handle),
      board: async () => (await listings.board()).entries,
      markets: () => assetList.get(),
      prices: () => assetList.prices(),
      closes: async (symbol) => {
        const r = await execution.chart({ symbol, timeframe: "1h", bars: 168 });
        return r.ok ? r.value.candles.flatMap((c) => c[4] ?? []) : [];
      },
    },
    wordmark,
  );
}

export const servicesFor = async (env: unknown, background: (work: Promise<unknown>) => void): Promise<Services> => {
  const parsed = Bindings.safeParse(env);
  if (!parsed.success) throw new Error(`worker bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  return buildServices(parsed.data, await anchorFor(parsed.data.DEVNET_KEYPAIR, parsed.data.DEVNET_RPC_URL), background, await vaultFor(parsed.data.VENUE_KEY_SECRET));
};

/** The minute's look at every market pattern alert with a new closed bar. */
export const checkAlerts = (env: Bindings): Promise<number> => buildServices(env, null, () => undefined).alerts.check(ALERT_MARKETS);
/** Markets one minute's check may ask about; they share the ten requests kept for the newest bars. */
const ALERT_MARKETS = 6;

export const deliveryFor = (env: unknown): DeliveryService => {
  const parsed = Bindings.safeParse(env);
  if (!parsed.success) throw new Error(`worker bindings: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const e = parsed.data;
  const fetchFn: FetchFn = async (url, init) => {
    const res = await fetch(url, init);
    return { ok: res.ok, status: res.status };
  };
  const now = () => systemClock.now();
  const vapid = vapidOf(e);
  const pushFetch: PushFetch = async (url, init) => {
    // A redirect could lead anywhere, so none is followed (MN-PH-1).
    const res = await fetch(url, { ...init, redirect: "manual" });
    return { ok: res.ok, status: res.status };
  };
  const senders = { ...(vapid === null ? {} : { push: newPushSender(new PushDeviceRepository(sqlDb(e.DB)), vapid, pushFetch, now) }), webhook: newWebhookSender(fetchFn, now), ...(e.TELEGRAM_BOT_TOKEN === undefined ? {} : { telegram: newTelegramSender(e.TELEGRAM_BOT_TOKEN, fetchFn, now) }) };
  return newDeliveryService({ notifications: newNotificationRepository(sqlDb(e.DB)), senders, queue: deliveryQueue(e.NOTIFY_QUEUE), clock: systemClock });
};
