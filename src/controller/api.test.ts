import { AgentRepository } from "../repository/agents.js";
import { GrowthRepository } from "../repository/growth.js";
import { GrowthService } from "../service/growth.js";
import { AgentService } from "../service/agents.js";
import { SetupService } from "../service/setups.js";
import { AlertService } from "../service/alerts.js";
import { LifecycleService } from "../service/lifecycle.js";
import { PushService } from "../service/push.js";
import { AlertRepository } from "../repository/alerts.js";
import { PushDeviceRepository } from "../repository/push-devices.js";
import { AssetRepository } from "../repository/assets.js";
import { AssetList, AssetService } from "../service/assets.js";
import { FakeJupiter, token } from "../../test/fake-jupiter.js";
import { HuntRepository } from "../repository/hunts.js";
import { HuntService, TokenLists } from "../service/hunts.js";
import fc from "fast-check";
import { jpeg } from "../../test/jpeg.js";
import { Growth as WebGrowth, Portfolio as WebPortfolio, Profile as WebProfile, PublicProfile, Run as WebRun } from "../../web/src/api/schemas.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { tapeArb } from "../../test/fixtures.js";
import { pass } from "../../test/stages.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import { EXAMPLE_STRATEGY } from "../core/strategy.js";
import { encodeFrame } from "../core/tape-codec.js";
import { newTapeFrameDao } from "../dao/tape-frames.js";
import { newTapeDao } from "../dao/tapes.js";
import { newKeyLimits } from "../do/key-limits.js";
import { fixedClock } from "../platform/clock.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newScenarioRepository, newStrategyRepository, newTapeRepository } from "../repository/catalog.js";
import { newRunRepository } from "../repository/runs.js";
import { newAuthService } from "../service/auth.js";
import { newOAuthService, pkceChallenge, TICKET_TTL_MS } from "../service/oauth.js";
import type { OAuthProvider } from "../platform/oauth.js";
import { newCatalogService } from "../service/catalog.js";
import { EvidenceService } from "../service/evidence.js";
import { HistoryService } from "../service/history.js";
import { ScenarioService } from "../service/scenarios.js";
import { HedgeRepository } from "../repository/hedges.js";
import { HedgeService } from "../service/hedges.js";
import { CopyRepository } from "../repository/copies.js";
import { CopyService } from "../service/copies.js";
import { StreamService } from "../service/stream.js";
import { StrategyLogService } from "../service/strategy-log.js";
import { PoolSignalService } from "../service/pool-signals.js";
import { PromoService } from "../service/promos.js";
import { ProfileService } from "../service/profile.js";
import { PortfolioService } from "../service/portfolio.js";
import { ProfileRepository } from "../repository/profiles.js";
import { CurveRepository } from "../repository/curves.js";
import { PeopleService } from "../service/people.js";
import { StrategyLogRepository } from "../repository/strategy-log.js";
import { newMarketService } from "../service/market.js";
import { newRunService } from "../service/runs.js";
import { newStudyService } from "../service/studies.js";
import { newNotifyService } from "../service/notify.js";
import { newNotificationRepository } from "../repository/notifications.js";
import { newWatchRepository } from "../repository/watches.js";
import { newWatchService } from "../service/watches.js";
import { newStudyRepository } from "../repository/studies.js";
import type { Services } from "../service/services.js";
import { ExecutionRepository } from "../repository/execution.js";
import { ExecutionService, LIVE_CONFIRMATION, newAccountReads, newMarketData } from "../service/execution.js";
import { newVault } from "../platform/vault.js";
import { FakeGaruda } from "../../test/fake-garuda.js";
import { EXAMPLE_PLAYBOOK } from "../core/playbook.js";
import { MarketStoreDao } from "../repository/market-store.js";
import { ListingRepository } from "../repository/listings.js";
import { ListingService } from "../service/listings.js";
import { MarketStore } from "../service/market-store.js";
import { CARD_META, CARD_MIME, CARD_URI } from "./cards.js";
import { newHttpApp } from "./http.js";
import { OPERATIONS } from "./operations.js";

const TAPE = "tape_aaaaaaaaaa";
let db: TestDb;
let services: Services;
let app: ReturnType<typeof newHttpApp>;
let clock: ReturnType<typeof fixedClock>;
let garuda: FakeGaruda;
let staff: Set<string>;

beforeEach(async () => {
  db = sqliteDb();
  staff = new Set();
  clock = fixedClock(1_700_000_000_000);
  garuda = new FakeGaruda(clock);
  let n = 1n;
  const random = () => seededRandom(n++);
  let k = 0;
  const runs = newRunRepository(db);
  const limits = newKeyLimits({ load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() }, clock, (id) => runs.exists(id));
  const catalog = newCatalogService(newStrategyRepository(db), newScenarioRepository(db), clock, random);
  const accounts = newAccountRepository(db);
  const auth = newAuthService(accounts, clock, random, () => (k++).toString(16).padStart(48, "a"));
  // A fake GitHub that enforces PKCE as the real one does: it remembers each state's challenge,
  // hands back the code "code-<state>", and confirms a code only with the matching verifier.
  const challenges = new Map<string, string>();
  const github: OAuthProvider = {
    authorizeUrl: (p) => {
      challenges.set(p.state, p.challenge);
      return `https://github.test/authorize?state=${p.state}&redirect_uri=${encodeURIComponent(p.redirectUri)}`;
    },
    account: async (code, verifier) => {
      const state = code.replace(/^code-/, "");
      if (challenges.get(state) !== (await pkceChallenge(verifier))) throw new Error("bad_verification_code");
      return { subject: "4242", handle: "octo" };
    },
  };
  const base = {
    auth,
    oauth: newOAuthService({ github }, accounts, auth, clock, random),
    catalog,
    market: newMarketService(newTapeRepository(db)),
    runs: newRunService({
      runs,
      tapes: newTapeRepository(db),
      blobs: { get: () => Promise.resolve(null) },
      catalog,
      slots: { reserve: (_k, r, i) => limits.reserve(r, i), confirm: (_k, r) => limits.confirm(r), release: (_k, r) => limits.release(r), finish: (_k, r) => limits.finish(r), quota: () => limits.quota() },
      clock,
      random,
      anchor: null,
      background: () => undefined,
    }),
  };
  const notify = newNotifyService({
    notifications: newNotificationRepository(db),
    watches: newWatchRepository(db),
    alerts: new AlertRepository(db),
    gate: { admit: (_k, id, dedupeKey, urgent) => limits.admitNotification(id, dedupeKey, urgent) },
    queue: null,
    clock,
    random,
    ownHost: "cognis.example",
    telegramSecret: "telegram-secret-0123456789",
  });
  const jupiter = new FakeJupiter();
  jupiter.tokensNow = [token({ createdAt: clock.now() - 1_800_000 })];
  const data = newMarketData(garuda, clock);
  const executionRepo = new ExecutionRepository(db);
  const execution = new ExecutionService({ repo: executionRepo, venue: garuda, data, store: new MarketStore(new MarketStoreDao(db), data, garuda, clock), vault: await newVault("cd".repeat(32)), clock, random, notify, refCode: "COGNIS", reads: newAccountReads(clock), wake: () => undefined });
  const assetRepo = new AssetRepository(db);
  const hunts = new HuntService({ repo: new HuntRepository(db), feed: jupiter, lists: new TokenLists(jupiter, clock), chain: null, wallets: null, clock, random, notify, wake: () => undefined });
  const profile = new ProfileService({ repo: new ProfileRepository(db), clock });
  const portfolio = new PortfolioService({ deployments: execution, hunts, assets: assetRepo, connections: executionRepo, curves: new CurveRepository(db), clock });
  services = {
    ...base,
    setups: new SetupService(execution),
    studies: newStudyService({ studies: newStudyRepository(db), tapes: newTapeRepository(db), catalog, runs: base.runs, clock, random, notify: null }),
    notify,
    watches: newWatchService({ watches: newWatchRepository(db), notify, clock, random }),
    alerts: new AlertService({ alerts: new AlertRepository(db), store: new MarketStore(new MarketStoreDao(db), data, garuda, clock), notify, clock, random }),
    push: new PushService({ devices: new PushDeviceRepository(db), clock, publicKey: "test-key" }),
    agents: new AgentService({ agents: new AgentRepository(db), clock }),
    growth: new GrowthService({ growth: new GrowthRepository(db), clock, staff }),
    lifecycle: new LifecycleService(execution),
    execution,
    scenarios: new ScenarioService(execution, catalog),
    evidence: new EvidenceService(execution, { range: () => Promise.resolve([]) }),
    history: new HistoryService(executionRepo.playbooks, new EvidenceService(execution, { range: () => Promise.resolve([]) })),
    logs: new StrategyLogService(new StrategyLogRepository(db), clock),
    hedges: new HedgeService({ repo: new HedgeRepository(db), data, store: new MarketStore(new MarketStoreDao(db), data, garuda, clock), funding: () => Promise.resolve(0.01), clock, random, notify, wake: () => undefined }),
    copies: new CopyService({ repo: new CopyRepository(db), phoenix: { walletTrades: () => Promise.reject(new Error("down")) }, data, hunts, clock, random, notify, wake: () => undefined }),
    stream: new StreamService(new StrategyLogRepository(db)),
    poolSignals: new PoolSignalService({ adapters: [], clock }),
    promos: new PromoService({ clock, entries: [], configs: [] }),
    profile,
    portfolio,
    people: new PeopleService({ profiles: profile, portfolio }),
    listings: new ListingService({ listings: new ListingRepository(db), execution: executionRepo, runner: execution, payments: null, clock, random, bytes: () => new Uint8Array(32).fill(7) }),
    hunts,
    assets: new AssetService({ repo: assetRepo, phoenix: { assets: () => Promise.resolve([]), depth: () => Promise.reject(new Error("down")) }, tokens: () => Promise.resolve([]), traded: () => Promise.resolve(new Set()), clock }, new AssetList({ assets: () => Promise.resolve([]), prices: () => Promise.resolve([]) }, clock)),
    card: () => Promise.resolve("<!doctype html><title>card</title>"),
    home: "https://cognis.example",
  };
  app = newHttpApp(() => Promise.resolve(services));
  const frames = fc.sample(tapeArb, { numRuns: 1, seed: 3 })[0] ?? [];
  await newTapeDao(db).insert({ id: TAPE, name: "fixture", poolAddresses: [], tickSeconds: 1, startedAt: 0, endedAt: 1, status: "done", r2Key: null }).run();
  const fd = newTapeFrameDao(db);
  await db.batch(frames.map((f) => fd.insert(TAPE, { tick: f.tick, ts: f.tick, frameJson: encodeFrame(f) })));
});
afterEach(() => db.close());

const call = async (path: string, init: { method?: string; key?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json", ...init.headers };
  if (init.key !== undefined) headers["authorization"] = `Bearer ${init.key}`;
  const res = await app.request(path, { method: init.method ?? "GET", headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
  const text = await res.text();
  const json: unknown = text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text;
  return { status: res.status, json };
};

// Response shapes the tests read, parsed rather than trusted.
const Data = <T extends z.ZodType>(data: T) => z.object({ data });
const ErrorPath = z.object({ error: z.object({ path: z.string() }) });
const Rpc = <T extends z.ZodType>(result: T) => z.object({ result });
const ToolText = Rpc(z.object({ content: z.array(z.object({ text: z.string() })).min(1), isError: z.boolean().optional() }));
const textOf = (json: unknown): string => ToolText.parse(json).result.content[0]?.text ?? "";
const Quota = z.object({ quota: z.strictObject({ runs_left_today: z.number().int(), concurrent_free: z.number().int() }) });

describe("HTTP API", () => {
  // MN-API-1: every data route refuses a request without a valid key and reads nothing.
  it("refuses data routes without a valid key", async () => {
    const routes = ["/api/v1/tapes", "/api/v1/pools", "/api/v1/strategies", "/api/v1/runs", "/api/v1/runs/run_aaaaaaaaaa", "/api/v1/scenarios", "/api/v1/profile", "/api/v1/portfolio", "/api/v1/portfolio/curves", "/api/v1/profile/picture"];
    for (const r of routes) {
      expect((await call(r)).status, r).toBe(401);
      expect((await call(r, { key: "cg_" + "0".repeat(48) })).status, r).toBe(401);
    }
    for (const o of OPERATIONS) expect((await call(`/api/v1/tools/${o.name}`, { method: "POST", body: {} })).status, o.name).toBe(401);
    expect((await call("/mcp", { method: "POST", body: {} })).status).toBe(401);
    expect((await call("/api/v1/health")).status).toBe(200);
    // MN-SD-7: the share link needs no key but only reads; any write to it needs a key.
    expect((await call(`/api/v1/share/${"0".repeat(32)}`)).status).toBe(404);
    for (const method of ["POST", "PUT", "DELETE"]) expect((await call(`/api/v1/share/${"0".repeat(32)}`, { method, body: {} })).status, method).toBe(401);
    expect(String((await call("/api/v1/guide")).json)).toContain("Data by Coingecko API");
  });

  // MN-HG-1, MN-KS-2: opening or closing a hedge and raising a size have no tool, only the person's own routes.
  it("keeps hedges and larger sizes out of the tool table", async () => {
    const { key } = await services.auth.createUser(null, "test");
    expect(OPERATIONS.map((o) => o.name).filter((n) => /hedge|exposure|trade_size/.test(n)).sort((a, b) => a.localeCompare(b))).toEqual(["get_exposure", "lower_trade_size"]);
    for (const [method, path] of [["GET", "/hedges"], ["POST", "/hedges"], ["POST", "/hedges/hedge_aaaaaaaaaa/close"], ["POST", "/deployments/dep_aaaaaaaaaa/size"]] as const) expect((await call(`/api/v1${path}`, method === "GET" ? {} : { method, body: {} })).status, path).toBe(401);
    expect((await call("/api/v1/hedges", { key })).json).toMatchObject({ data: { hedges: [] } });
    expect((await call("/api/v1/tools/get_exposure", { method: "POST", key, body: {} })).json).toMatchObject({ data: { offer: null, hedge: null, paper: { net_usd: "0.00" } } });
    expect((await call("/api/v1/hedges", { method: "POST", key, body: { market: "BTC", side: "up" } })).status).toBe(400);
    expect((await call("/api/v1/hedges", { method: "POST", key, body: { market: "SOL", side: "short", size: "1", price: "100", loss_limit_usd: "5" } })).status).toBe(409);
    expect((await call("/api/v1/hedges/nope/close", { method: "POST", key })).status).toBe(400);
    expect((await call("/api/v1/hedges/hedge_aaaaaaaaaa/close", { method: "POST", key })).status).toBe(404);
    expect((await call("/api/v1/deployments/dep_aaaaaaaaaa/size", { method: "POST", key, body: { risk_bps: "5" } })).status).toBe(400);
    expect((await call("/api/v1/deployments/dep_aaaaaaaaaa/size", { method: "POST", key, body: { risk_bps: 5 } })).status).toBe(404);
  });

  it("runs the agent workflow over HTTP", async () => {
    const { key } = await services.auth.createUser(null, "test");
    const bad = await call("/api/v1/tools/create_strategy", { method: "POST", key, body: { strategy: { ...EXAMPLE_STRATEGY, risk: { max_drawdown_pct: 20.001, max_open_positions: 2, cooldown_ticks: 8 } } } });
    expect(bad.status).toBe(400);
    expect(ErrorPath.parse(bad.json).error.path).toBe("risk.max_drawdown_pct");

    const created = await call("/api/v1/tools/create_strategy", { method: "POST", key, body: { strategy: EXAMPLE_STRATEGY } });
    expect(created.status).toBe(200);
    const sid = Data(z.object({ id: z.string() })).parse(created.json).data.id;
    const run = await call("/api/v1/runs", { method: "POST", key, body: { strategy: sid, tape: TAPE, scenario: "rug_storm", idempotency_key: "x" } });
    expect(run.status).toBe(200);
    const started = Data(z.object({ id: z.string(), report: z.object({ detail: z.string() }) })).parse(run.json).data;
    expect(started.report.detail).toBe("summary");
    const id = started.id;
    expect(Data(z.object({ report: z.object({ detail: z.string(), equity_curve: z.array(z.unknown()).min(1) }) })).parse((await call(`/api/v1/runs/${id}?detail=full`, { key })).json).data.report.detail).toBe("full");
    expect((await call(`/api/v1/runs/${id}?detail=huge`, { key })).status).toBe(400);
    expect((await call("/api/v1/tools/nope", { method: "POST", key })).status).toBe(404);
    expect((await call("/api/v1/tools/start_run", { method: "POST", key, body: { strategy: sid, tape: TAPE, extra: 1 } })).status).toBe(400);
    expect((await call("/api/v1/tools/get_run", { method: "POST", key, body: "not an object" })).status).toBe(400);
    // Every keyed response, success or error, carries the quota, read after the call.
    expect(Quota.parse(bad.json).quota).toEqual({ runs_left_today: 500, concurrent_free: 5 });
    for (const r of [run, await call("/api/v1/tools/nope", { method: "POST", key }), await call("/api/v1/tapes", { key })]) {
      expect(Quota.parse(r.json).quota).toEqual({ runs_left_today: 499, concurrent_free: 5 });
    }
    const pools = await call("/api/v1/pools", { key });
    expect(Data(z.array(z.unknown())).parse(pools.json).data.length).toBeGreaterThan(0);

    // MN-API-2: another user's key sees none of it.
    const other = await services.auth.createUser(null, "other");
    expect((await call(`/api/v1/runs/${id}`, { key: other.key })).status).toBe(404);
    expect((await call(`/api/v1/strategies/${sid}`, { key: other.key })).status).toBe(404);
    expect(Data(z.array(z.unknown())).parse((await call("/api/v1/runs", { key: other.key })).json).data).toEqual([]);
  });
});

describe("watches over HTTP", () => {
  // The web app parses every run with its own schemas (web/src/api/schemas.ts). A report holds
  // filled orders and refused ones, and the web schema must take both, or the run view breaks.
  it("every run the API returns parses with the web app's schema, fills and rejections alike", async () => {
    const { key } = await services.auth.createUser(null, "web");
    const kinds = new Set<string>();
    for (const pct of [20, 100]) {
      const strategy = { ...EXAMPLE_STRATEGY, entry: { all: [{ metric: "liquidity_usd", op: ">", value: 0 }] }, size: { type: "pct_equity", value: pct, max_slippage_pct: 50 }, risk: { max_drawdown_pct: 90, max_open_positions: 2, cooldown_ticks: 0 } };
      const sid = Data(z.object({ id: z.string() })).parse((await call("/api/v1/tools/create_strategy", { method: "POST", key, body: { strategy } })).json).data.id;
      const id = Data(z.object({ id: z.string() })).parse((await call("/api/v1/runs", { method: "POST", key, body: { strategy: sid, tape: TAPE, scenario: "rug_storm" } })).json).data.id;
      const run = WebRun.parse(Data(z.unknown()).parse((await call(`/api/v1/runs/${id}?detail=full`, { key })).json).data);
      for (const f of run.report?.fills ?? []) kinds.add(f.kind);
    }
    expect([...kinds].sort()).toEqual(["fill", "rejection"]);
  });

  it("creates, lists and deletes a watch, and refuses another workspace's", async () => {
    const { key } = await services.auth.createUser(null, "w");
    const other = await services.auth.createUser(null, "o");
    const body = { name: "volume doubles", universe: { min_liquidity_usd: 50_000, max_pools: 3 }, conditions: { all: [{ metric: "volume_1h_change_pct", op: ">", value: 100 }] } };
    const made = await call("/api/v1/tools/create_watch", { method: "POST", key, body });
    expect(made.status).toBe(200);
    const id = Data(z.object({ id: z.string(), cooldown_ticks: z.number(), severity: z.string() })).parse(made.json).data;
    expect([id.cooldown_ticks, id.severity]).toEqual([60, "info"]);
    const listed = Data(z.array(z.object({ id: z.string(), last_fired: z.null() }))).parse((await call("/api/v1/tools/list_watches", { method: "POST", key, body: {} })).json).data;
    expect(listed.map((w) => w.id)).toEqual([id.id]);
    expect((await call("/api/v1/tools/delete_watch", { method: "POST", key: other.key, body: { watch: id.id } })).status).toBe(404);
    expect((await call("/api/v1/tools/delete_watch", { method: "POST", key, body: { watch: id.id } })).status).toBe(200);
    const bad = await call("/api/v1/tools/create_watch", { method: "POST", key, body: { ...body, conditions: { all: [{ metric: "volume_1h_change_pct", op: ">", value: 100, ticks: 0 }] } } });
    expect([bad.status, ErrorPath.parse(bad.json).error.path]).toEqual([400, "conditions.all[0].ticks"]);
  });
});

describe("profile and portfolio over HTTP and MCP", () => {
  // The API replies are parsed with the web app's own schemas, so a server field rename cannot
  // silently break the portfolio screen.
  const Profile = WebProfile;
  const Portfolio = WebPortfolio;

  it("reads defaults, saves only sent fields and never another user's profile (MN-PR-1, MN-PR-2)", async () => {
    const { key } = await services.auth.createUser(null, "profile");
    const other = await services.auth.createUser(null, "other");
    const first = await call("/api/v1/profile", { key });
    expect(first.status).toBe(200);
    expect(Profile.parse(Data(z.unknown()).parse(first.json).data)).toEqual({ display_name: "", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "UTC", risk_posture: "balanced", default_program: "squire", updated_at: null });
    expect((await app.request("/api/v1/profile", { headers: { authorization: `Bearer ${key}` } })).headers.get("cache-control")).toBe("no-store");

    const saved = await call("/api/v1/profile", { method: "PUT", key, body: { display_name: "  Ada  ", timezone: "Europe/London" } });
    expect(saved.status).toBe(200);
    expect(Profile.parse(Data(z.unknown()).parse(saved.json).data)).toEqual({ display_name: "Ada", handle: null, bio: "", visibility: "private", picture_at: null, timezone: "Europe/London", risk_posture: "balanced", default_program: "squire", updated_at: clock.now() });
    const partial = await call("/api/v1/profile", { method: "PUT", key, body: { risk_posture: "aggressive" } });
    expect(Profile.parse(Data(z.unknown()).parse(partial.json).data)).toMatchObject({ display_name: "Ada", timezone: "Europe/London", risk_posture: "aggressive", default_program: "squire" });
    expect(Profile.parse(Data(z.unknown()).parse((await call("/api/v1/profile", { key })).json).data)).toMatchObject({ display_name: "Ada", risk_posture: "aggressive" });
    // The other account still sees the defaults, and its own save does not touch the first.
    expect(Profile.parse(Data(z.unknown()).parse((await call("/api/v1/profile", { key: other.key })).json).data)).toMatchObject({ display_name: "", risk_posture: "balanced", updated_at: null });
    await call("/api/v1/profile", { method: "PUT", key: other.key, body: { display_name: "Mallory" } });
    expect(Profile.parse(Data(z.unknown()).parse((await call("/api/v1/profile", { key })).json).data).display_name).toBe("Ada");

    for (const bad of [{ api_key: "cg_" + "0".repeat(48) }, { seed_phrase: "x" }, { display_name: "Ada", extra: 1 }, { timezone: "EST" }, { display_name: "a\nb" }, { risk_posture: "reckless" }, {}, { display_name: 7 }]) {
      const r = await call("/api/v1/profile", { method: "PUT", key, body: bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect(Profile.parse(Data(z.unknown()).parse((await call("/api/v1/profile", { key })).json).data)).toMatchObject({ display_name: "Ada", timezone: "Europe/London", risk_posture: "aggressive", default_program: "squire" });
  });

  it("works as MCP tools too", async () => {
    const { key } = await services.auth.createUser(null, "tools");
    const profile = await call("/api/v1/tools/get_profile", { method: "POST", key, body: {} });
    expect(profile.status).toBe(200);
    expect(Profile.parse(Data(z.unknown()).parse(profile.json).data)).toMatchObject({ timezone: "UTC", updated_at: null });
    const updated = await call("/api/v1/tools/update_profile", { method: "POST", key, body: { default_program: "knight-2", timezone: "Asia/Tokyo" } });
    expect(updated.status).toBe(200);
    expect(Profile.parse(Data(z.unknown()).parse(updated.json).data)).toMatchObject({ default_program: "knight-2", timezone: "Asia/Tokyo", updated_at: clock.now() });
    expect((await call("/api/v1/tools/update_profile", { method: "POST", key, body: { secret: "x" } })).status).toBe(400);
    const portfolio = await call("/api/v1/tools/get_portfolio", { method: "POST", key, body: {} });
    expect(portfolio.status).toBe(200);
    expect(Portfolio.parse(Data(z.unknown()).parse(portfolio.json).data).deployments.count).toBe(0);
  });

  it("reads an empty portfolio as zero and shows the caller's own paper deployment after it starts (MN-PO-1..3)", async () => {
    const { key } = await services.auth.createUser(null, "portfolio");
    const other = await services.auth.createUser(null, "other");
    const empty = await call("/api/v1/portfolio", { key });
    expect(empty.status).toBe(200);
    const v0 = Portfolio.parse(Data(z.unknown()).parse(empty.json).data);
    expect(v0.deployments.count).toBe(0);
    expect(v0.deployments.by_mode.paper).toEqual({ count: 0, running: 0, starting_usd: "0.00", equity_usd: "0.00", pnl_usd: "0.00" });
    expect(v0.hunts.by_mode.paper).toMatchObject({ count: 0, starting_sol: "0.00", equity_sol: "0.00", pnl_sol: "0.00" });
    expect(v0.watchlist).toEqual({ total: 0, perps: 0, tokens: 0 });
    expect(v0.connections).toEqual({ total: 0, sandbox: 0, live: 0 });
    expect((await app.request("/api/v1/portfolio", { headers: { authorization: `Bearer ${key}` } })).headers.get("cache-control")).toBe("no-store");

    const made = await call("/api/v1/tools/create_playbook", { method: "POST", key, body: { playbook: EXAMPLE_PLAYBOOK } });
    const playbook = Data(z.object({ playbook: z.string() })).parse(made.json).data.playbook;
    await pass(db, playbook, "knight");
    const started = await call("/api/v1/tools/start_deployment", { method: "POST", key, body: { playbook, program: "knight" } });
    const deployment = Data(z.object({ deployment: z.string() })).parse(started.json).data.deployment;
    const v1 = Portfolio.parse(Data(z.unknown()).parse((await call("/api/v1/portfolio", { key })).json).data);
    expect(v1.deployments.count).toBe(1);
    expect(v1.deployments.running).toBe(1);
    expect(v1.deployments.by_mode.paper.count).toBe(1);
    expect(v1.deployments.by_mode.paper.equity_usd).toBe(v1.deployments.by_mode.paper.starting_usd);
    expect(v1.deployments.by_mode.live.count).toBe(0);
    expect(v1.deployments.items).toEqual([expect.objectContaining({ id: deployment, mode: "paper", status: "active" })]);
    const vOther = Portfolio.parse(Data(z.unknown()).parse((await call("/api/v1/portfolio", { key: other.key })).json).data);
    expect(vOther.deployments.count).toBe(0);
    expect(vOther.deployments.items).toEqual([]);
  });
});

describe("public profiles over HTTP", () => {
  const Profile = WebProfile;
  const profileOf = (json: unknown) => Profile.parse(Data(z.unknown()).parse(json).data);
  const picture = Buffer.from(jpeg({ meta: true })).toString("base64");

  it("is private until its owner says so, private again at once, and looks missing while private (MN-PR-1, MN-PR-7)", async () => {
    const { key } = await services.auth.createUser(null, "ada");
    const missing = await call("/api/v1/people/nobody_here");
    expect(missing.status).toBe(404);
    expect((await call("/api/v1/profile/visibility", { method: "PUT", key, body: { visibility: "public" } })).status).toBe(409);
    await call("/api/v1/profile", { method: "PUT", key, body: { handle: "Ada_L", display_name: "Ada", bio: "Trades SOL." } });
    await call("/api/v1/profile/picture", { method: "PUT", key, body: { picture } });
    const hidden = await call("/api/v1/people/ada_l");
    expect([hidden.status, hidden.json]).toEqual([missing.status, missing.json]);
    expect((await call("/api/v1/people/ada_l/picture")).status).toBe(404);

    expect(profileOf((await call("/api/v1/profile/visibility", { method: "PUT", key, body: { visibility: "public" } })).json).visibility).toBe("public");
    const page = await app.request("/api/v1/people/ADA_L");
    expect([page.status, page.headers.get("cache-control")]).toEqual([200, "no-store"]);
    const shown = PublicProfile.parse(Data(z.unknown()).parse(await page.json()).data);
    expect(shown).toMatchObject({ handle: "ada_l", display_name: "Ada", bio: "Trades SOL.", usd: { count: 0, runs: [], curve: [] } });
    const img = await app.request("/api/v1/people/ada_l/picture");
    expect([img.status, img.headers.get("content-type"), img.headers.get("x-content-type-options"), img.headers.get("cache-control")]).toEqual([200, "image/jpeg", "nosniff", "no-store"]);
    expect(Buffer.from(await img.arrayBuffer()).includes("SECRET")).toBe(false);

    // A save of another field leaves it public; going private hides both at once.
    expect(profileOf((await call("/api/v1/profile", { method: "PUT", key, body: { bio: "x" } })).json).visibility).toBe("public");
    await call("/api/v1/profile/visibility", { method: "PUT", key, body: { visibility: "private" } });
    expect((await call("/api/v1/people/ada_l")).json).toEqual(missing.json);
    expect((await call("/api/v1/people/ada_l/picture")).status).toBe(404);
  });

  it("shows a paper run without its id, user or rules (MN-PR-4), and no tool can publish (MN-PR-6)", async () => {
    const { key, userId } = await services.auth.createUser(null, "runs");
    const made = await call("/api/v1/tools/create_playbook", { method: "POST", key, body: { playbook: EXAMPLE_PLAYBOOK } });
    const playbook = Data(z.object({ playbook: z.string() })).parse(made.json).data.playbook;
    await pass(db, playbook, "knight");
    const started = await call("/api/v1/tools/start_deployment", { method: "POST", key, body: { playbook, program: "knight" } });
    const id = Data(z.object({ deployment: z.string() })).parse(started.json).data.deployment;
    await call("/api/v1/profile", { method: "PUT", key, body: { handle: "runner", timezone: "Asia/Tokyo" } });
    await call("/api/v1/profile/visibility", { method: "PUT", key, body: { visibility: "public" } });
    const page = await call("/api/v1/people/runner");
    const shown = PublicProfile.parse(Data(z.unknown()).parse(page.json).data);
    expect(shown.usd).toMatchObject({ count: 1, running: 1, runs: [{ status: "running", pnl: "0.00" }] });
    expect(shown.usd.curve.at(-1)?.[1]).toBe("0.00");
    const text = JSON.stringify(page.json);
    for (const secret of [id, userId, playbook.split("@")[0] ?? "", "Asia/Tokyo", "balanced", "squire", "entry", "sandbox", "live"]) expect(text, secret).not.toContain(secret);
    expect(OPERATIONS.filter((o) => /visib|picture|publish_profile/.test(o.name))).toEqual([]);
    expect((await call("/api/v1/tools/update_profile", { method: "POST", key, body: { visibility: "private" } })).status).toBe(400);
  });

  it("gives a handle to one account, and refuses what is not a small JPEG", async () => {
    const a = await services.auth.createUser(null, "a");
    const b = await services.auth.createUser(null, "b");
    expect((await call("/api/v1/profile", { method: "PUT", key: a.key, body: { handle: "same" } })).status).toBe(200);
    const taken = await call("/api/v1/profile", { method: "PUT", key: b.key, body: { handle: "SAME", bio: "b" } });
    expect(taken.status).toBe(409);
    expect(profileOf((await call("/api/v1/profile", { key: b.key })).json)).toMatchObject({ handle: null, bio: "" });
    for (const bad of [{ picture: "PHN2Zz4=" }, { picture: "not base64!" }, { picture: "A".repeat(90_000) }, {}, { picture, type: "image/svg+xml" }]) expect((await call("/api/v1/profile/picture", { method: "PUT", key: a.key, body: bad })).status).toBe(400);
    expect(profileOf((await call("/api/v1/profile/picture", { method: "PUT", key: a.key, body: { picture } })).json).picture_at).toBe(clock.now());
    expect(profileOf((await call("/api/v1/profile/picture", { method: "DELETE", key: a.key })).json).picture_at).toBeNull();
  });
});

describe("following strategies over HTTP", () => {
  it("MN-WL-6: streams with a key only, resumes by the last id, and refuses another's run", async () => {
    const { key } = await services.auth.createUser(null, "s");
    const get = (path: string, headers: Record<string, string> = {}) => app.request(`/api/v1/stream${path}`, { headers: { authorization: `Bearer ${key}`, ...headers } });
    expect((await app.request("/api/v1/stream")).status).toBe(401);
    const s = await get("?max_s=0");
    expect(s.headers.get("content-type")).toContain("text/event-stream");
    expect(await s.text()).toMatch(/event: from\ndata: \{"cursor":0\}\nid: 0/);
    expect(await (await get("?max_s=0&after=3", { "last-event-id": "7" })).text()).toContain("id: 7");
    expect((await get("?run=dep_aaaaaaaaaa")).status).toBe(404);
    expect((await get("?after=-1")).status).toBe(400);
    expect((await call("/api/v1/tools/watch_strategies", { method: "POST", key, body: {} })).status).toBe(200);
  });
});

describe("notifications over HTTP", () => {
  it("notifies, lists the inbox, marks read, and links Telegram only with the bot secret", async () => {
    const { key } = await services.auth.createUser(null, "n");
    const sent = await call("/api/v1/tools/notify_user", { method: "POST", key, body: { title: "BONK/SOL broke out", severity: "notable", dedupe_key: "bonk" } });
    expect(sent.status).toBe(200);
    const id = Data(z.object({ id: z.string(), merged: z.boolean() })).parse(sent.json).data.id;
    const inbox = Data(z.array(z.object({ id: z.string(), read: z.boolean(), label: z.string() }))).parse((await call("/api/v1/inbox", { key })).json).data;
    expect(inbox.map((n) => [n.id, n.read])).toEqual([[id, false]]);
    expect(inbox[0]?.label).toContain("Simulated");
    expect((await call(`/api/v1/inbox/${id}/read`, { method: "POST", key })).status).toBe(200);
    expect((await call("/api/v1/inbox?since=x", { key })).status).toBe(400);
    const stream = await app.request("/api/v1/inbox/stream?max_s=0", { headers: { authorization: `Bearer ${key}` } });
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    const events = await stream.text();
    expect(events).toContain("event: notification");
    expect(events).toContain(id);
    // Resuming after the last event seen sends nothing again.
    const lastId = /id: ([0-9]+)/.exec(events)?.[1] ?? "";
    const resumed = await app.request("/api/v1/inbox/stream?max_s=0", { headers: { authorization: `Bearer ${key}`, "last-event-id": lastId } });
    expect(await resumed.text()).not.toContain(id);
    expect((await call("/api/v1/inbox")).status).toBe(401);
    expect((await call("/api/v1/tools/notify_user", { method: "POST", key, body: { title: "go to evil.example" } })).status).toBe(400);

    const code = Data(z.object({ code: z.string() })).parse((await call("/api/v1/channels/telegram", { method: "POST", key })).json).data.code;
    const update = { message: { chat: { id: 42 }, text: `/start ${code}` } };
    expect((await call("/api/v1/telegram/webhook", { method: "POST", body: update, headers: { "x-telegram-bot-api-secret-token": "wrong" } })).status).toBe(200);
    expect(Data(z.array(z.unknown())).parse((await call("/api/v1/channels", { key })).json).data).toEqual([]);
    await call("/api/v1/telegram/webhook", { method: "POST", body: update, headers: { "x-telegram-bot-api-secret-token": "telegram-secret-0123456789" } });
    expect(Data(z.array(z.object({ kind: z.string() }))).parse((await call("/api/v1/channels", { key })).json).data.map((c) => c.kind)).toEqual(["telegram"]);
    expect((await call("/api/v1/channels/webhook", { method: "PUT", key, body: { url: "http://insecure.example/x" } })).status).toBe(400);
    expect(Data(z.object({ secret: z.string() })).parse((await call("/api/v1/channels/webhook", { method: "PUT", key, body: { url: "https://hooks.example.org/x" } })).json).data.secret).toMatch(/^whsec_/);
    expect((await call("/api/v1/channels/telegram", { method: "DELETE", key })).status).toBe(200);
    expect((await call("/api/v1/channels/sms", { method: "DELETE", key })).status).toBe(400);
  });
});

describe("MCP", () => {
  const rpc = (key: string, id: number, method: string, params: object) =>
    call("/mcp", { method: "POST", key, headers: { accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id, method, params } });

  it("lists every operation as a tool and runs one", async () => {
    const { key } = await services.auth.createUser(null, "agent");
    const init = await rpc(key, 1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test-agent", version: "1" } });
    expect(init.status).toBe(200);
    expect(Rpc(z.object({ serverInfo: z.object({ name: z.string() }) })).parse(init.json).result.serverInfo.name).toBe("cognis");
    const list = await rpc(key, 2, "tools/list", {});
    // Each request stands alone, so the name given in the first one has to be kept for the rest.
    expect((await call("/api/v1/agents", { key })).json).toMatchObject({ ok: true, data: [{ name: "test-agent", version: "1" }] });
    await rpc(key, 9, "tools/call", { name: "notify_user", arguments: { title: "Hello", body: "From here", severity: "info" } });
    expect(JSON.stringify((await call("/api/v1/inbox", { key })).json)).toContain('"agent":"test-agent"');
    expect(Rpc(z.object({ tools: z.array(z.object({ name: z.string(), inputSchema: z.object({ type: z.literal("object") }) })) })).parse(list.json).result.tools.map((t) => t.name).sort()).toEqual(OPERATIONS.map((o) => o.name).sort());
    const guide = await rpc(key, 3, "tools/call", { name: "get_guide", arguments: {} });
    expect(textOf(guide.json)).toContain("Workflow");
    const invalid = await rpc(key, 4, "tools/call", { name: "validate_strategy", arguments: { strategy: { name: "x" } } });
    expect(z.object({ ok: z.boolean() }).parse(JSON.parse(textOf(invalid.json))).ok).toBe(false);
    const missing = await rpc(key, 5, "tools/call", { name: "get_run", arguments: { run: "run_aaaaaaaaaa" } });
    expect(ToolText.parse(missing.json).result.isError).toBe(true);
    for (const r of [guide, missing]) {
      const last = ToolText.parse(r.json).result.content.at(-1)?.text ?? "";
      expect(Quota.parse(JSON.parse(last)).quota).toEqual({ runs_left_today: 500, concurrent_free: 5 });
    }
  });
});

describe("sign-in with GitHub or Google (OAuth, checklist section 10)", () => {
  const raw = (path: string, init: RequestInit = {}) => app.request(path, { redirect: "manual", ...init });
  const fragment = (res: Response): URLSearchParams => new URLSearchParams((res.headers.get("location") ?? "").split("#")[1] ?? "");
  const startState = async (): Promise<string> => {
    const res = await raw("/api/v1/auth/oauth/github/start");
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get("location") ?? "");
    expect(to.host).toBe("github.test");
    expect(to.searchParams.get("redirect_uri")).toBe("http://localhost/api/v1/auth/oauth/github/callback");
    return to.searchParams.get("state") ?? "";
  };
  const redeem = (ticket: string) => call("/api/v1/auth/oauth/redeem", { method: "POST", body: { ticket } });
  const KeyReply = Data(z.object({ key: z.string(), userId: z.string() }));

  it("lists only the providers that are set up", async () => {
    expect((await call("/api/v1/auth/providers")).json).toEqual({ ok: true, data: { providers: ["github"], privy_app_id: null } });
  });

  it("start → provider → callback gives a ticket once; the ticket gives a working key once", async () => {
    const state = await startState();
    const back = await raw(`/api/v1/auth/oauth/github/callback?code=code-${state}&state=${state}`);
    expect(back.status).toBe(302);
    expect(back.headers.get("location")?.startsWith("/app/sign-in#")).toBe(true);
    expect(back.headers.get("cache-control")).toBe("no-store");
    const ticket = fragment(back).get("ticket") ?? "";
    expect(ticket).toMatch(/^[0-9a-f]{64}$/);

    const first = await redeem(ticket);
    expect(first.status).toBe(200);
    const key = KeyReply.parse(first.json).data.key;
    expect((await call("/api/v1/tools/list_tapes", { method: "POST", key, body: {} })).status).toBe(200);
    expect((await redeem(ticket)).status).toBe(401);

    // The same callback again: its state is used up.
    const replay = await raw(`/api/v1/auth/oauth/github/callback?code=code-${state}&state=${state}`);
    expect(fragment(replay).get("oauth_error")).toBe("refused");
  });

  it("the same GitHub account signs in to the same user", async () => {
    const users: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const state = await startState();
      const ticket = fragment(await raw(`/api/v1/auth/oauth/github/callback?code=code-${state}&state=${state}`)).get("ticket") ?? "";
      users.push(KeyReply.parse((await redeem(ticket)).json).data.userId);
    }
    expect(users[0]).toBe(users[1]);
  });

  it("refuses a code without its own state's verifier, an unknown state, a provider that is off, and a declined sign-in", async () => {
    const a = await startState();
    const b = await startState();
    // The code for state a, presented with state b: b's verifier does not match a's challenge.
    expect(fragment(await raw(`/api/v1/auth/oauth/github/callback?code=code-${a}&state=${b}`)).get("oauth_error")).toBe("refused");
    expect(fragment(await raw(`/api/v1/auth/oauth/github/callback?code=code-x&state=${"0".repeat(32)}`)).get("oauth_error")).toBe("refused");
    expect(fragment(await raw(`/api/v1/auth/oauth/google/callback?code=code-${a}&state=${a}`)).get("oauth_error")).toBe("refused");
    expect(fragment(await raw("/api/v1/auth/oauth/google/start")).get("oauth_error")).toBe("unavailable");
    expect(fragment(await raw("/api/v1/auth/oauth/github/callback?error=access_denied")).get("oauth_error")).toBe("declined");
  });

  it("no made-up ticket or state ever signs anyone in", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[0-9a-f]{64}$/), fc.stringMatching(/^[0-9a-f]{32}$/), async (ticket, state) => {
        expect((await redeem(ticket)).status).toBe(401);
        expect(fragment(await raw(`/api/v1/auth/oauth/github/callback?code=code-${state}&state=${state}`)).has("ticket")).toBe(false);
      }),
      { numRuns: 50 },
    );
  });

  it("a ticket expires after two minutes", async () => {
    const state = await startState();
    const ticket = fragment(await raw(`/api/v1/auth/oauth/github/callback?code=code-${state}&state=${state}`)).get("ticket") ?? "";
    clock.advance(TICKET_TTL_MS);
    expect((await redeem(ticket)).status).toBe(401);
  });
});

describe("venue execution over HTTP and MCP", () => {
  const KEY = "gks_supersecretvalue1234";
  const signIn = async (): Promise<string> => {
    return (await services.auth.createUser(null, "test")).key;
  };
  const tool = (key: string, name: string, input: unknown) => call(`/api/v1/tools/${name}`, { method: "POST", key, body: input });

  it("shows the programs to anyone, with the referral link and its disclosure", async () => {
    const r = await call("/api/v1/programs");
    expect(r.status).toBe(200);
    const d = Data(z.object({ programs: z.array(z.object({ id: z.string(), signup_url: z.string() })), referral: z.object({ url: z.string(), disclosure: z.string() }) })).parse(r.json).data;
    expect(d.programs.map((p) => p.id)).toEqual(["pixel_knight", "squire", "knight"]);
    expect(d.referral.url).toBe("https://garuda.markets/?ref=COGNIS");
    expect(d.referral.disclosure).toContain("commission");
  });

  it("lists every venue with its integration, and shows no promo callout unless one is switched on", async () => {
    const v = Data(z.array(z.object({ id: z.string(), status: z.enum(["live", "soon", "incoming"]), capabilities: z.array(z.string()), integration: z.enum(["ready", "planned"]), paper_only: z.boolean() }))).parse((await call("/api/v1/venues")).json).data;
    const byId = new Map(v.map((x) => [x.id, x]));
    expect(byId.get("garuda")).toMatchObject({ status: "live", integration: "ready", paper_only: false });
    expect(byId.get("epicentral")).toMatchObject({ status: "incoming", integration: "planned", paper_only: true });
    expect(byId.get("epicentral")?.capabilities).toContain("options");
    expect(byId.get("orca")).toMatchObject({ integration: "planned", paper_only: true });
    // Which ways of signing in there are is the same for everyone, so it may be kept (MN-WEB-10).
    expect((await app.request("/api/v1/auth/providers")).headers.get("cache-control")).toBe("public, max-age=300, stale-while-revalidate=3600");
    const promos = await app.request("/api/v1/promos");
    expect(promos.status).toBe(200);
    expect(promos.headers.get("cache-control")).toBe("no-store");
    expect(Data(z.array(z.unknown())).parse(await promos.json()).data).toEqual([]);
  });

  // Found in use on 2026-12-24: a failed answer was marked cacheable, so one bad minute at
  // Garuda kept the page broken for five, and "Try again" read the kept failure back.
  it("lets browsers keep only a good, current answer", async () => {
    const kept = async () => {
      const res = await app.request("/api/v1/programs");
      return { status: res.status, cache: res.headers.get("cache-control") };
    };
    garuda.down = true;
    expect(await kept()).toEqual({ status: 500, cache: "no-store" });
    garuda.down = false;
    expect(await kept()).toEqual({ status: 200, cache: "public, max-age=300, stale-while-revalidate=600" });
    garuda.down = true;
    clock.advance(3_600_000);
    expect(await kept()).toEqual({ status: 200, cache: "no-store" });
    expect(Data(z.object({ current: z.boolean(), programs: z.array(z.unknown()) })).parse((await call("/api/v1/programs")).json).data).toMatchObject({ current: false });
    garuda.down = false;
  });

  it("draws a card in agent chat without putting its prices in front of the model", async () => {
    const key = await signIn();
    const send = async (id: number, method: string, params: unknown) => (await call("/mcp", { method: "POST", key, headers: { accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id, method, params } })).json;
    const Tools = Rpc(z.object({ tools: z.array(z.object({ name: z.string(), _meta: z.object({ ui: z.object({ resourceUri: z.string() }) }).optional() })) }));
    const tools = Tools.parse(await send(1, "tools/list", {})).result.tools;
    expect(tools.find((t) => t.name === "backtest_playbook")?._meta?.ui.resourceUri).toBe(CARD_URI);
    // MN-CARD-1: a card shows what a tool did. Of the tools that change something, only these draw one.
    expect(tools.filter((t) => t._meta !== undefined && /^(start|stop|restart|create|delete|set|follow|publish)_/.test(t.name)).map((t) => t.name).sort()).toEqual(["create_alert", "restart_deployment", "set_variables", "start_deployment", "stop_deployment"]);
    const page = Rpc(z.object({ contents: z.array(z.object({ mimeType: z.string(), text: z.string() })) })).parse(await send(2, "resources/read", { uri: CARD_URI })).result.contents[0];
    expect(page).toMatchObject({ mimeType: CARD_MIME });
    const Called = Rpc(z.object({ content: z.array(z.object({ text: z.string() })), _meta: z.object({ [CARD_META]: z.object({ kind: z.string(), data: z.unknown(), prices: z.object({ candles: z.array(z.unknown()) }) }) }) }));
    const r = Called.parse(await send(3, "tools/call", { name: "backtest_playbook", arguments: { draft: EXAMPLE_PLAYBOOK } })).result;
    expect(r._meta[CARD_META]?.kind).toBe("backtest");
    expect(r._meta[CARD_META]?.prices.candles.length).toBeGreaterThan(9);
    expect(r.content.map((c) => c.text).join("")).not.toContain("candles");
    // A chat that draws nothing still gets the address of the page that does; a draft has no page.
    const shown = (content: readonly { text: string }[]): unknown => content.map((c): unknown => JSON.parse(c.text)).find((c) => z.object({ page: z.string() }).safeParse(c).success) ?? null;
    expect(shown(r.content)).toBeNull();
    const made = Rpc(z.object({ content: z.array(z.object({ text: z.string() })) })).parse(await send(4, "tools/call", { name: "create_playbook", arguments: { playbook: EXAMPLE_PLAYBOOK } })).result;
    const saved = z.object({ playbook: z.string() }).parse(JSON.parse(made.content[0]?.text ?? "null")).playbook;
    const again = Called.parse(await send(5, "tools/call", { name: "backtest_playbook", arguments: { playbook: saved } })).result;
    expect(JSON.stringify(shown(again.content))).toMatch(new RegExp(`/app/playbooks/${saved.split("@")[0] ?? ""}"}$`));
  });

  // SPEC.md "Day levels": the page and the agent's card get the same levels, and the model is spared each day's whole profile.
  it("reads marked bars over MCP, saves nothing, and draws the levels on its card", async () => {
    const key = await signIn();
    const plain = garuda.candles;
    garuda.candles = async (...asked) => (await plain(...asked)).map((c, i) => ({ ...c, high: c.high + 1_000_000n * BigInt(i % 7), volume: 100_000_000n }));
    const Levels = z.object({ vwap: z.array(z.number().nullable()), days: z.array(z.object({ rows: z.array(z.unknown()).optional() })) });
    const Chart = z.object({ candles: z.array(z.tuple([z.number()], z.number())), levels: Levels.optional() });
    const chart = Data(Chart).parse((await call("/api/v1/chart?symbol=SOL&timeframe=1h&bars=200&levels=1", { key })).json).data;
    expect(chart.levels?.vwap).toHaveLength(chart.candles.length);
    expect(chart.levels?.days.length).toBeGreaterThan(1);
    expect(chart.levels?.days.every((d) => (d.rows?.length ?? 0) > 0)).toBe(true);
    expect(Data(Chart).parse((await call("/api/v1/chart?symbol=SOL&timeframe=1h&bars=200", { key })).json).data.levels).toBeUndefined();
    expect((await call("/api/v1/chart?symbol=SOL&levels=yes", { key })).status).toBe(400);
    const send = async (name: string, args: unknown) => (await call("/mcp", { method: "POST", key, headers: { accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json;
    const Called = Rpc(z.object({ content: z.array(z.object({ text: z.string() })), _meta: z.object({ [CARD_META]: z.object({ kind: z.string(), prices: Chart }) }) }));
    const bars = Called.parse(await send("get_candles", { symbol: "SOL", timeframe: "1h", bars: 200, levels: true })).result;
    expect(bars.content[0]?.text).toContain("vwap");
    expect(bars.content[0]?.text).not.toContain('"rows"');
    expect(bars._meta[CARD_META]?.prices.levels?.days.some((d) => (d.rows?.length ?? 0) > 0)).toBe(true);
    const time = chart.candles[45]?.[0] ?? 0;
    const read = Called.parse(await send("read_setup", { symbol: "SOL", timeframe: "1h", marks: [{ time, side: "long" }], line: "sma(low, 1) - 0.01" })).result;
    expect(read._meta[CARD_META]?.kind).toBe("setup");
    expect(read._meta[CARD_META]?.prices.candles.some((c) => c[0] === time)).toBe(true);
    expect(read.content[0]?.text).toContain("every_time");
    // MN-DL-4: reading makes nothing.
    expect(JSON.stringify((await call("/api/v1/playbooks", { key })).json)).not.toContain("own line");
  });

  it("serves stored bars as a CSV file, to signed-in people only", async () => {
    expect((await call("/api/v1/candles/SOL/1h")).status).toBe(401);
    const key = await signIn();
    const res = await app.request("/api/v1/candles/SOL/1h", { headers: { authorization: `Bearer ${key}` } });
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(await res.text()).toBe("time,open,high,low,close\n");
    expect((await call("/api/v1/candles/SOL/2h", { key })).status).toBe(400);
    expect(Data(z.object({ entries: z.array(z.unknown()) })).parse((await call("/api/v1/leaderboard")).json).data.entries).toEqual([]);
  });

  it("goes from a playbook to a live start, and never sends the key back", async () => {
    const key = await signIn();
    for (const path of ["/api/v1/playbooks", "/api/v1/deployments", "/api/v1/venue/connections", "/api/v1/venue/markets"]) expect((await call(path)).status, path).toBe(401);
    expect((await call("/api/v1/deployments/live", { method: "POST", body: {} })).status).toBe(401);
    const made = await tool(key, "create_playbook", { playbook: EXAMPLE_PLAYBOOK });
    const playbook = Data(z.object({ playbook: z.string() })).parse(made.json).data.playbook;
    const match = await tool(key, "match_programs", { playbook });
    expect(Data(z.object({ tiers: z.array(z.unknown()), suggested: z.null() })).parse(match.json).data.tiers).toHaveLength(3);
    expect(ErrorPath.parse((await tool(key, "backtest_playbook", { playbook, policy: { daily_stop_bps: 300, drawdown_stop_bps: 450, risk_per_trade_bps: 50, max_leverage_x100: 300, max_trades_per_day: 6, max_losses_in_row: 3, daily_profit_cap_bps: 450 } })).json).error.path).toBe("policy.daily_stop_bps");

    const add = () => call("/api/v1/venue/connections", { method: "POST", key, body: { label: "Squire", key: KEY } });
    expect(ErrorPath.parse((await add()).json).error.path).toBe("signup");
    expect((await call("/api/v1/venue/signup", { method: "POST", key })).status).toBe(200);
    const added = await add();
    expect(added.status).toBe(200);
    const connection = Data(z.object({ id: z.string() })).parse(added.json).data.id;
    expect(JSON.stringify([added.json, (await call("/api/v1/venue/connections", { key })).json])).not.toContain("supersecret");

    // The example never trades on flat prices, so its backtest does not clear it for live.
    const start = () => call("/api/v1/deployments/live", { method: "POST", key, body: { playbook, connection, confirm: LIVE_CONFIRMATION } });
    expect((await start()).status).toBe(409);
    expect((await tool(key, "start_deployment", { playbook })).status).toBe(409);
    await pass(db, playbook, "knight");
    const paper = await tool(key, "start_deployment", { playbook });
    const deployment = Data(z.object({ deployment: z.string() })).parse(paper.json).data.deployment;
    expect(Data(z.object({ status: z.string(), label: z.string() })).parse((await call(`/api/v1/deployments/${deployment}`, { key })).json).data).toEqual({ status: "active", label: "Simulated" });
    // Another workspace sees none of it.
    const other = await signIn();
    expect((await call(`/api/v1/deployments/${deployment}`, { key: other })).status).toBe(404);
    expect((await tool(other, "stop_deployment", { deployment })).status).toBe(404);
    expect((await tool(key, "stop_deployment", { deployment })).status).toBe(200);
  });

  // MN-EX-7: the tool table is all that MCP serves.
  it("has no tool that connects a key or starts a live deployment", async () => {
    expect(OPERATIONS.map((o) => o.name).filter((n) => /connect|signup|live/.test(n))).toEqual([]);
    const key = await signIn();
    expect((await tool(key, "start_deployment", { playbook: "play_aaaaaaaaaa", mode: "live" })).status).toBe(400);
  });
});

// SPEC.md "Growth numbers".
describe("growth over HTTP", () => {
  const count = async (): Promise<unknown> => (await db.prepare("SELECT * FROM visits").all()).results;

  it("answers 204 to every visit, and keeps only the total", async () => {
    const headers = { "user-agent": "Mozilla/5.0", "cf-connecting-ip": "10.1.2.3", cookie: "a=b" };
    const send = (b: string) => app.request("/api/v1/visit", { method: "POST", headers, body: b });
    for (const b of [JSON.stringify({ page: "/docs", source: "a.com", device: "phone" }), "", "{", "[1]", "x".repeat(5_000), JSON.stringify({ page: "/", pad: "x".repeat(2_000) })]) expect((await send(b)).status, b.slice(0, 20)).toBe(204);
    expect(await count()).toEqual([{ day: 19_675, page: "docs", source: "a.com", device: "phone", count: 1 }]);
    db.close();
    expect((await send(JSON.stringify({ page: "/", device: "phone" }))).status).toBe(204);
    app = newHttpApp(() => Promise.reject(new Error("bad bindings")));
    expect((await send("{}")).status).toBe(204);
    db = sqliteDb();
  });

  // MN-GR-2: someone not named gets what a page that does not exist gets.
  it("shows the numbers to staff only", async () => {
    const owner = await services.auth.createUser(null, "owner");
    const other = await services.auth.createUser(null, "other");
    staff.add(owner.userId);
    const raw = async (path: string, key?: string) => {
      const res = await app.request(path, { headers: key === undefined ? {} : { authorization: `Bearer ${key}` } });
      return [res.status, await res.text(), [...res.headers]];
    };
    for (const key of [other.key, undefined]) expect(await raw("/api/v1/growth?from=x", key)).toEqual(await raw("/api/v1/nothing-here?from=x", key));
    expect((await call("/api/v1/growth", { key: other.key })).status).toBe(404);
    const seen = await call("/api/v1/growth", { key: owner.key });
    expect(WebGrowth.parse(Data(z.unknown()).parse(seen.json).data).funnel.signed_up).toBe(2);
    expect((await call("/api/v1/growth?from=2&to=1", { key: owner.key })).status).toBe(400);
    expect(OPERATIONS.filter((o) => o.name.includes("growth"))).toEqual([]);
  });

  // A source that cannot be read never stops a sign-in.
  it("takes any source on sign-in", async () => {
    for (const [i, source] of [undefined, null, 7, { a: 1 }, "x".repeat(900)].entries()) {
      const r = await call("/api/v1/auth/privy", { method: "POST", body: { token: "t".repeat(30), source } });
      // This server has no Privy: getting that far means the body was taken.
      expect(r.status, `source ${String(i)}`).toBe(404);
      const s = await call("/api/v1/auth/siws/verify", { method: "POST", body: { nonce: "0".repeat(32), signature: "1".repeat(88), source } });
      expect(s.status, `source ${String(i)}`).toBe(401);
    }
  });
});
