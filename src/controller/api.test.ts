import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { tapeArb } from "../../test/fixtures.js";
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
import { newCatalogService } from "../service/catalog.js";
import { newMarketService } from "../service/market.js";
import { newRunService } from "../service/runs.js";
import { newStudyService } from "../service/studies.js";
import { newNotifyService } from "../service/notify.js";
import { newNotificationRepository } from "../repository/notifications.js";
import { newWatchRepository } from "../repository/watches.js";
import { newWatchService } from "../service/watches.js";
import { newStudyRepository } from "../repository/studies.js";
import type { Services } from "../service/services.js";
import { newHttpApp } from "./http.js";
import { OPERATIONS } from "./operations.js";

const TAPE = "tape_aaaaaaaaaa";
let db: TestDb;
let services: Services;
let app: ReturnType<typeof newHttpApp>;

beforeEach(async () => {
  db = sqliteDb();
  const clock = fixedClock(1_700_000_000_000);
  let n = 1n;
  const random = () => seededRandom(n++);
  let k = 0;
  const runs = newRunRepository(db);
  const limits = newKeyLimits({ load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() }, clock, (id) => runs.exists(id));
  const catalog = newCatalogService(newStrategyRepository(db), newScenarioRepository(db), clock, random);
  const base = {
    auth: newAuthService(newAccountRepository(db), clock, random, () => (k++).toString(16).padStart(48, "a")),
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
    gate: { admit: (_k, id, dedupeKey, urgent) => limits.admitNotification(id, dedupeKey, urgent) },
    queue: null,
    clock,
    random,
    ownHost: "cognis.example",
    telegramSecret: "telegram-secret-0123456789",
  });
  services = {
    ...base,
    studies: newStudyService({ studies: newStudyRepository(db), tapes: newTapeRepository(db), catalog, runs: base.runs, clock, random, notify: null }),
    notify,
    watches: newWatchService({ watches: newWatchRepository(db), notify, clock, random }),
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
    const routes = ["/api/v1/tapes", "/api/v1/pools", "/api/v1/strategies", "/api/v1/runs", "/api/v1/runs/run_aaaaaaaaaa", "/api/v1/scenarios"];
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
