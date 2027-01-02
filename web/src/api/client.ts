import { z } from "zod";
import { apiKey, keyStore, type KeyStorage } from "./key.js";
import type { periodBody } from "../domain/period.js";
import { InboxItem, MarketAlert, NotifyChannel, PatternLook, PushState, SeenAgent, type Severity, TelegramCode } from "./schemas.js";
import { Access, Exposure, HedgeView, ApiError, Backtest, Basket, BasketStarted, Board, Booked, BuiltSwap, Challenge, Chart, SetupRead, Checked, Mine, Stored, Connections, Deployment, DeploymentDetail, Envelope, type Guardrails, Hunt, HuntDetail, HuntPreview, HuntStarted, IssuedKey, Language, Match, OptimisePart, Playbook, Pool, Programs, Readiness, History, OpenedTest, Replayed, RecordCheck, Run, Started, Validation, Venue, VenueAccount, VenueMarket, Scenarios, StrategyDetail, StrategySummary, Sweep, Tape, Timeline, FoundAssets, MyAssets, Inspection, StrategyLog, ScenarioRun, Comparison, OrderBook, TapePrices, Promos, Profile, type ProfilePatch, Portfolio, PublicProfile, Curves, type Visibility, Growth } from "./schemas.js";

// The only module that talks to /api/v1. Every reply is parsed with zod; a failure of any kind
// (network, HTTP, the API's own error, a reply of the wrong shape) comes back as one ApiError,
// never as a throw, so a screen can always say what went wrong.

export type Outcome<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export { apiKey, keyStore, type KeyStorage };

const failure = (code: string, message: string, fix?: string): Outcome<never> => ({ ok: false, error: fix === undefined ? { code, message } : { code, message, fix } });

const BUSY = failure("unavailable", "Cognis is busy right now.", "Wait a minute and try again.");

async function call<T extends z.ZodType>(path: string, schema: T, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Outcome<z.output<T>>> {
  const key = apiKey.get();
  const headers: Record<string, string> = { accept: "application/json" };
  if (key !== null) headers["authorization"] = `Bearer ${key}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return failure("aborted", "cancelled");
    return failure("network", "Cognis did not answer.", "Check your connection and try again.");
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    if (res.status === 404) return failure("not_found", "There is nothing here.");
    return res.status >= 500 ? BUSY : failure("bad_reply", `The server sent something that is not JSON (HTTP ${String(res.status)}).`);
  }
  return readReply(res.status, json, schema);
}

/**
 * What a JSON reply means. A 5xx that is not in Cognis's own shape came from the host in front of
 * it (Cloudflare answers for a worker that ran out of time or memory), so it is a wait, not a mismatch.
 */
export function readReply<T extends z.ZodType>(status: number, json: unknown, schema: T): Outcome<z.output<T>> {
  const shapeError = failure("bad_reply", "The server's reply did not have the expected shape.", "Reload the page; if it keeps happening, the web app and API versions differ.");
  const env = Envelope.safeParse(json);
  if (!env.success) return status >= 500 ? BUSY : shapeError;
  if (!env.data.ok) {
    const err = ApiError.safeParse(env.data.error);
    return err.success ? { ok: false, error: err.data } : status >= 500 ? BUSY : shapeError;
  }
  const data = schema.safeParse(env.data.data);
  return data.success ? { ok: true, data: data.data } : shapeError;
}

/** A file behind the key: a plain link could not send it. */
async function file(path: string): Promise<Outcome<Blob>> {
  const key = apiKey.get();
  try {
    const res = await fetch(`/api/v1${path}`, { headers: key === null ? {} : { authorization: `Bearer ${key}` } });
    if (!res.ok) return failure("unavailable", "The file could not be made.", "Try again in a minute.");
    return { ok: true, data: await res.blob() };
  } catch {
    return failure("network", "The download stopped.", "Check your connection and try again.");
  }
}

export type PeriodBody = ReturnType<typeof periodBody>;

export const api = {
  devKey: () => call("/auth/dev", IssuedKey, { method: "POST" }),
  challenge: (address: string) => call("/auth/siws/challenge", Challenge, { method: "POST", body: { address } }),
  verify: (nonce: string, signature: string, source?: string) => call("/auth/siws/verify", IssuedKey, { method: "POST", body: { nonce, signature, source } }),
  providers: (signal?: AbortSignal) => call("/auth/providers", z.object({ providers: z.array(z.string()), privy_app_id: z.string().nullable().default(null) }), signal === undefined ? {} : { signal }),
  privy: (token: string, source?: string) => call("/auth/privy", IssuedKey, { method: "POST", body: { token, source } }),
  growth: (from: number, to: number, signal?: AbortSignal) => call(`/growth?from=${String(from)}&to=${String(to)}`, Growth, signal === undefined ? {} : { signal }),

  tapes: (signal?: AbortSignal) => call("/tapes", z.array(Tape), signal === undefined ? {} : { signal }),
  pools: (signal?: AbortSignal) => call("/pools", z.array(Pool), signal === undefined ? {} : { signal }),
  strategies: (signal?: AbortSignal) => call("/strategies", z.array(StrategySummary), signal === undefined ? {} : { signal }),
  strategy: (ref: string, signal?: AbortSignal) => call(`/strategies/${encodeURIComponent(ref)}`, StrategyDetail, signal === undefined ? {} : { signal }),
  scenarios: (signal?: AbortSignal) => call("/scenarios", Scenarios, signal === undefined ? {} : { signal }),
  runs: (signal?: AbortSignal) => call("/runs", z.array(Run), signal === undefined ? {} : { signal }),
  run: (id: string, signal?: AbortSignal) => call(`/runs/${encodeURIComponent(id)}?detail=full`, Run, signal === undefined ? {} : { signal }),
  timeline: (id: string, signal?: AbortSignal) => call(`/runs/${encodeURIComponent(id)}/timeline`, Timeline, signal === undefined ? {} : { signal }),
  explain: (id: string, signal?: AbortSignal) => call(`/runs/${encodeURIComponent(id)}/explain`, z.array(z.string()), signal === undefined ? {} : { signal }),
  createScenario: (scenario: unknown) => call("/tools/create_scenario", z.object({ id: z.string(), version: z.number() }), { method: "POST", body: { scenario } }),
  runScenario: (body: { playbook: string } | { draft: unknown }, scenario: unknown) => call("/tools/run_scenario", ScenarioRun, { method: "POST", body: { ...body, scenario, steps: 200 } }),
  comparePlaybooks: (playbooks: readonly string[], scenarios: readonly string[]) => call("/tools/compare_playbooks", Comparison, { method: "POST", body: { playbooks, scenarios } }),
  log: (run: string, signal?: AbortSignal) => call("/tools/get_strategy_log", StrategyLog, { method: "POST", body: { run, limit: 300 }, ...(signal === undefined ? {} : { signal }) }),
  orderBook: (symbol: string, signal?: AbortSignal) => call("/tools/get_order_book", OrderBook, { method: "POST", body: { symbol }, ...(signal === undefined ? {} : { signal }) }),
  tapePrices: (pool: string, tape: string, signal?: AbortSignal) => call("/tools/get_tape_prices", TapePrices, { method: "POST", body: { pool, tape }, ...(signal === undefined ? {} : { signal }) }),
  stopRun: (run: string) => call("/tools/stop_run", Run, { method: "POST", body: { run } }),
  startRun: (body: { strategy: string; tape: string; scenario: string }) => call("/runs", Run, { method: "POST", body }),
  programs: (signal?: AbortSignal) => call("/programs", Programs, signal === undefined ? {} : { signal }),
  markets: (signal?: AbortSignal) => call("/venue/markets", z.array(VenueMarket), signal === undefined ? {} : { signal }),
  playbooks: (signal?: AbortSignal) => call("/playbooks", z.array(Playbook), signal === undefined ? {} : { signal }),
  playbook: (ref: string, signal?: AbortSignal) => call(`/playbooks/${encodeURIComponent(ref)}`, Playbook, signal === undefined ? {} : { signal }),
  language: (signal?: AbortSignal) => call("/tools/get_playbook_schema", Language, { method: "POST", body: {}, ...(signal === undefined ? {} : { signal }) }),
  check: (playbook: unknown, signal: AbortSignal) => call("/tools/validate_playbook", Checked, { method: "POST", body: { playbook }, signal }),
  savePlaybook: (playbook: unknown, id: string | null) => call("/tools/create_playbook", z.object({ playbook: z.string() }), { method: "POST", body: id === null ? { playbook } : { playbook, id } }),
  backtest: (body: { playbook: string } | { draft: unknown }, program: string, policy: Guardrails | null, period?: PeriodBody) => call("/tools/backtest_playbook", Backtest, { method: "POST", body: { ...body, program, record: true, ...(policy === null ? {} : { policy }), ...(period === undefined ? {} : { period }) } }),
  mapPart: (draft: unknown, program: string, policy: Guardrails | null, over: readonly string[], part: number, period?: PeriodBody) =>
    call("/tools/sweep_playbook", Sweep, { method: "POST", body: { draft, program, map_part: part, ...(over.length === 0 ? {} : { over }), ...(policy === null ? {} : { policy }), ...(period === undefined ? {} : { period }) } }),
  sweep: (draft: unknown, program: string, policy: Guardrails | null, over: readonly string[], symbol: string, timeframe: string, period?: PeriodBody) =>
    call("/tools/sweep_playbook", Sweep, { method: "POST", body: { draft, program, symbols: [symbol], timeframes: [timeframe], ...(over.length === 0 ? {} : { over }), ...(policy === null ? {} : { policy }), ...(period === undefined ? {} : { period }) } }),
  tighten: (deployment: string, policy: Partial<Guardrails>) => call("/tools/tighten_guardrails", z.object({ note: z.string() }), { method: "POST", body: { deployment, policy } }),
  setSize: (deployment: string, risk_bps: number) => call(`/deployments/${encodeURIComponent(deployment)}/size`, z.object({ note: z.string() }), { method: "POST", body: { risk_bps } }),
  exposure: (market: string, keep: number, signal?: AbortSignal) => call("/tools/get_exposure", Exposure, { method: "POST", body: { market, keep_pct: keep }, ...(signal === undefined ? {} : { signal }) }),
  hedges: (signal?: AbortSignal) => call("/hedges", z.object({ hedges: z.array(HedgeView) }), signal === undefined ? {} : { signal }),
  openHedge: (body: { market: string; side: string; size: string; price: string; loss_limit_usd: string }) => call("/hedges", z.object({ hedge: z.string() }), { method: "POST", body }),
  closeHedge: (hedge: string) => call(`/hedges/${encodeURIComponent(hedge)}/close`, z.object({ hedge: z.string() }), { method: "POST" }),
  match: (body: { playbook: string } | { draft: unknown }, period?: PeriodBody) => call("/tools/match_programs", Match, { method: "POST", body: { ...body, ...(period === undefined ? {} : { period }) } }),
  optimise: (body: { draft: unknown; program: string; over: readonly unknown[]; tests: number; min_trades: number; part: number }, policy: Guardrails | null, period?: PeriodBody) =>
    call("/tools/optimize_playbook", OptimisePart, { method: "POST", body: { ...body, ...(policy === null ? {} : { policy }), ...(period === undefined ? {} : { period }) } }),
  history: (playbook: string, signal?: AbortSignal) => call("/tools/list_backtests", History, { method: "POST", body: { playbook }, ...(signal === undefined ? {} : { signal }) }),
  test: (test: string, signal?: AbortSignal) => call("/tools/get_backtest", OpenedTest, { method: "POST", body: { test }, ...(signal === undefined ? {} : { signal }) }),
  replay: (test: string) => call("/tools/get_backtest", Replayed, { method: "POST", body: { test, replay: true } }),
  checkRecord: (record: unknown) => call("/tools/check_backtest", RecordCheck, { method: "POST", body: { record } }),
  validate: (playbook: string, program: string, policy: Guardrails | null) => call("/tools/run_validation", Validation, { method: "POST", body: { playbook, program, ...(policy === null ? {} : { policy }) } }),
  readiness: (playbook: string, program: string, signal?: AbortSignal) => call("/tools/get_readiness", Readiness, { method: "POST", body: { playbook, program }, ...(signal === undefined ? {} : { signal }) }),
  deployments: (signal?: AbortSignal) => call("/deployments", z.array(Deployment), signal === undefined ? {} : { signal }),
  deployment: (id: string, signal?: AbortSignal) => call(`/deployments/${encodeURIComponent(id)}`, DeploymentDetail, signal === undefined ? {} : { signal }),
  start: (body: { playbook: string; mode: "paper" | "sandbox"; program?: string; connection?: string; policy?: Guardrails }) => call("/tools/start_deployment", Started, { method: "POST", body }),
  startLive: (body: { playbook: string; connection: string; confirm: string }) => call("/deployments/live", Started, { method: "POST", body }),
  stopDeployment: (deployment: string) => call("/tools/stop_deployment", z.unknown(), { method: "POST", body: { deployment } }),
  assets: (kind: string, query: string, signal?: AbortSignal) => call("/tools/browse_assets", FoundAssets, { method: "POST", body: { kind, query }, ...(signal === undefined ? {} : { signal }) }),
  inspect: (draft: unknown, symbol: string, signal?: AbortSignal) => call("/tools/inspect_playbook", Inspection, { method: "POST", body: { draft, symbol, bars: 300 }, ...(signal === undefined ? {} : { signal }) }),
  myAssets: (signal?: AbortSignal) => call("/tools/list_my_assets", MyAssets, { method: "POST", body: {}, ...(signal === undefined ? {} : { signal }) }),
  setAsset: (on: boolean, kind: string, ref: string) => call(`/tools/${on ? "add_asset" : "remove_asset"}`, z.unknown(), { method: "POST", body: { kind, ref } }),
  hunts: (signal?: AbortSignal) => call("/hunts", z.array(Hunt), signal === undefined ? {} : { signal }),
  hunt: (id: string, signal?: AbortSignal) => call(`/hunts/${encodeURIComponent(id)}`, HuntDetail, signal === undefined ? {} : { signal }),
  previewHunt: (file: unknown) => call("/tools/preview_token_hunt", HuntPreview, { method: "POST", body: file }),
  startHunt: (file: unknown) => call("/tools/start_token_hunt", HuntStarted, { method: "POST", body: file }),
  startLiveHunt: (body: { trial: string; wallet: string; confirm: string }) => call("/hunts/live", HuntStarted, { method: "POST", body }),
  stopHunt: (hunt: string) => call("/tools/stop_token_hunt", z.unknown(), { method: "POST", body: { hunt } }),
  buildSwap: (hunt: string, ask: string) => call(`/hunts/${encodeURIComponent(hunt)}/asks/${encodeURIComponent(ask)}/build`, BuiltSwap, { method: "POST" }),
  relaySwap: (hunt: string, ask: string, transaction: string) => call(`/hunts/${encodeURIComponent(hunt)}/asks/${encodeURIComponent(ask)}/relay`, z.object({ signature: z.string() }), { method: "POST", body: { transaction } }),
  confirmSwap: (hunt: string, ask: string, signature: string) => call(`/hunts/${encodeURIComponent(hunt)}/asks/${encodeURIComponent(ask)}/confirm`, Booked, { method: "POST", body: { signature } }),
  declineSwap: (hunt: string, ask: string) => call(`/hunts/${encodeURIComponent(hunt)}/asks/${encodeURIComponent(ask)}/decline`, z.unknown(), { method: "POST" }),
  venues: (signal?: AbortSignal) => call("/venues", z.array(Venue), signal === undefined ? {} : { signal }),
  promos: (signal?: AbortSignal) => call("/promos", Promos, signal === undefined ? {} : { signal }),
  profile: (signal?: AbortSignal) => call("/profile", Profile, signal === undefined ? {} : { signal }),
  saveProfile: (patch: ProfilePatch) => call("/profile", Profile, { method: "PUT", body: patch }),
  setVisibility: (visibility: Visibility) => call("/profile/visibility", Profile, { method: "PUT", body: { visibility } }),
  myPicture: (signal?: AbortSignal) => call("/profile/picture", z.object({ picture: z.string().nullable() }), signal === undefined ? {} : { signal }),
  setPicture: (picture: string) => call("/profile/picture", Profile, { method: "PUT", body: { picture } }),
  dropPicture: () => call("/profile/picture", Profile, { method: "DELETE" }),
  person: (handle: string, signal?: AbortSignal) => call(`/people/${encodeURIComponent(handle)}`, PublicProfile, signal === undefined ? {} : { signal }),
  curves: (signal?: AbortSignal) => call("/portfolio/curves", Curves, signal === undefined ? {} : { signal }),
  portfolio: (signal?: AbortSignal) => call("/portfolio", Portfolio, signal === undefined ? {} : { signal }),
  venueAccount: (id: string, signal?: AbortSignal) => call(`/venue/accounts/${encodeURIComponent(id)}`, VenueAccount, signal === undefined ? {} : { signal }),
  connections: (signal?: AbortSignal) => call("/venue/connections", Connections, signal === undefined ? {} : { signal }),
  connect: (body: { label: string; key: string; account?: string }) => call("/venue/connections", z.unknown(), { method: "POST", body }),
  disconnect: (id: string) => call(`/venue/connections/${encodeURIComponent(id)}`, z.unknown(), { method: "DELETE" }),
  stateSignup: () => call("/venue/signup", z.unknown(), { method: "POST" }),
  chart: (q: { symbol: string; timeframe: string; bars: number; to?: number; levels?: boolean }, signal?: AbortSignal) =>
    call(`/chart?${new URLSearchParams({ symbol: q.symbol, timeframe: q.timeframe, bars: String(q.bars), ...(q.to === undefined ? {} : { to: String(q.to) }), ...(q.levels === true ? { levels: "1" } : {}) }).toString()}`, Chart, signal === undefined ? {} : { signal }),
  readSetup: (body: { symbol: string; timeframe: string; marks: readonly { time: number; side: "long" | "short" }[]; level?: string; way?: "bounce" | "break"; room?: number; reward?: number; hold?: number }, signal?: AbortSignal) => call("/tools/read_setup", SetupRead, { method: "POST", body, ...(signal === undefined ? {} : { signal }) }),
  stored: (signal?: AbortSignal) => call("/candles", Stored, signal === undefined ? {} : { signal }),
  candleFile: (symbol: string, timeframe: string, range?: { from: number; to: number }) => file(`/candles/${encodeURIComponent(symbol)}/${encodeURIComponent(timeframe)}${range === undefined ? "" : `?from=${String(range.from)}&to=${String(range.to)}`}`),
  board: (signal?: AbortSignal) => call("/leaderboard", Board, signal === undefined ? {} : { signal }),
  mine: (signal?: AbortSignal) => call("/listings/mine", Mine, signal === undefined ? {} : { signal }),
  list: (body: unknown) => call("/listings", z.object({ listing: z.string() }), { method: "POST", body }),
  withdraw: (id: string) => call(`/listings/${encodeURIComponent(id)}`, z.unknown(), { method: "DELETE" }),
  ask: (id: string, note: string) => call(`/listings/${encodeURIComponent(id)}/ask`, Access, { method: "POST", body: { note } }),
  checkPayment: (id: string) => call(`/listings/${encodeURIComponent(id)}/check`, Access, { method: "POST" }),
  answer: (id: string, user: string, allow: boolean) => call(`/listings/${encodeURIComponent(id)}/answer`, z.unknown(), { method: "POST", body: { user, allow } }),
  follow: (listing: string) => call("/tools/follow_strategy", Started, { method: "POST", body: { listing } }),
  basket: (body: unknown) => call("/tools/test_product", Basket, { method: "POST", body }),
  startBasket: (body: unknown) => call("/tools/start_product", BasketStarted, { method: "POST", body }),
  inbox: (signal?: AbortSignal) => call("/inbox?limit=100", z.array(InboxItem), signal === undefined ? {} : { signal }),
  markRead: (id: string) => call(`/inbox/${encodeURIComponent(id)}/read`, z.unknown(), { method: "POST" }),
  channels: (signal?: AbortSignal) => call("/channels", z.array(NotifyChannel), signal === undefined ? {} : { signal }),
  dropChannel: (kind: NotifyChannel["kind"]) => call(`/channels/${kind}`, z.unknown(), { method: "DELETE" }),
  telegramCode: () => call("/channels/telegram", TelegramCode, { method: "POST" }),
  setWebhook: (url: string, min_severity: Severity) => call("/channels/webhook", z.object({ secret: z.string(), header: z.string() }), { method: "PUT", body: { url, min_severity } }),
  push: (signal?: AbortSignal) => call("/push", PushState, signal === undefined ? {} : { signal }),
  agents: (signal?: AbortSignal) => call("/agents", z.array(SeenAgent), signal === undefined ? {} : { signal }),
  addDevice: (device: { endpoint: string; p256dh: string; auth: string; label: string }) => call("/push/devices", z.unknown(), { method: "POST", body: device }),
  dropDevice: (endpoint: string) => call("/push/devices/remove", z.unknown(), { method: "POST", body: { endpoint } }),
  alerts: (signal?: AbortSignal) => call("/tools/list_alerts", z.array(MarketAlert), { method: "POST", body: {}, ...(signal === undefined ? {} : { signal }) }),
  lookFor: (body: unknown, signal?: AbortSignal) => call("/tools/check_pattern", PatternLook, { method: "POST", body, ...(signal === undefined ? {} : { signal }) }),
  addAlert: (body: unknown) => call("/tools/create_alert", MarketAlert, { method: "POST", body }),
  dropAlert: (alert: string) => call("/tools/delete_alert", z.unknown(), { method: "POST", body: { alert } }),
  addKey: (label: string) => call("/keys", z.object({ key_id: z.string(), key: z.string(), note: z.string() }), { method: "POST", body: { label } }),
  revokeKey: (id: string) => call(`/keys/${encodeURIComponent(id)}`, z.unknown(), { method: "DELETE" }),
};
