import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AppError, ErrorCode, Result } from "../model/errors.js";
import type { Caller } from "../service/auth.js";
import { GUIDE } from "../service/guide.js";
import type { Services } from "../service/services.js";
import { DeviceInput, EndpointInput } from "../service/push.js";
import { WebhookInput } from "../service/notify.js";
import { jsonSafe } from "../service/views.js";
import { StreamQuery as RunStreamQuery } from "../service/stream.js";
import { HedgeRef, OpenHedgeInput } from "../service/hedges.js";
import { CandlesInput, ConnectionInput, ResizeInput, StartLiveInput } from "../service/execution.js";
import { AnswerInput, AskInput, ListInput } from "../service/listings.js";
import { AnswerAskInput, LiveHuntInput } from "../service/hunts.js";
import { VisibilityInput } from "../model/profile.js";
import { PictureInput } from "../service/profile.js";
import { TIMEFRAMES } from "../model/venue.js";
import { idSchema } from "../model/ids.js";
import { handleMcp } from "./mcp.js";
import { inputError, operation, OPERATIONS, type OpContext } from "./operations.js";
import { firstSource } from "../service/growth.js";

// /api/v1 and /mcp. Every route that touches data authenticates first (MN-API-1); the caller
// comes only from the key, never from the request body (MN-API-2).

type Env = { Variables: { caller: Caller; services: Services } };

export type ServicesFor = (env: unknown, background: (work: Promise<unknown>) => void) => Promise<Services>;

/** The request's waitUntil, or a no-op catch when there is none (tests, Node). */
const backgroundOf = (c: Context) => (work: Promise<unknown>) => {
  const settled = work.catch(() => undefined);
  try {
    c.executionCtx.waitUntil(settled);
  } catch {
    // no execution context: the promise still runs to completion
  }
};

const STATUS: Record<ErrorCode, 400 | 401 | 404 | 409 | 429 | 500> = {
  invalid_input: 400,
  unauthorized: 401,
  not_found: 404,
  conflict: 409,
  limit_reached: 429,
  internal: 500,
};

const errorBody = (error: AppError) => ({ ok: false, error });

const reply = (c: Context, r: Result<unknown>) => (r.ok ? c.json({ ok: true, data: jsonSafe(r.value) }) : c.json(errorBody(r.error), STATUS[r.error.code]));

const body = async (c: Context): Promise<unknown> => {
  const text = await c.req.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export function newHttpApp(servicesFor: ServicesFor): Hono {
  const app = new Hono();
  const api = new Hono<Env>();

  api.get("/health", (c) => c.json({ ok: true }));
  api.get("/guide", (c) => c.text(GUIDE));
  api.get("/tools", (c) => c.json({ ok: true, data: OPERATIONS.map((o) => ({ name: o.name, description: o.description })) }));

  // Getting a key. Sign-In With Solana: the wallet signs a text challenge, never a transaction.
  const SiwsChallenge = z.strictObject({ address: z.string().min(32).max(44) });
  const SiwsVerify = z.strictObject({ nonce: z.string().regex(/^[0-9a-f]{32}$/), signature: z.string().min(64).max(100), source: z.unknown().optional() });
  api.post("/auth/siws/challenge", async (c) => {
    const input = SiwsChallenge.safeParse(await body(c));
    if (!input.success) return c.json(errorBody(inputError(input.error)), 400);
    const s = await servicesFor(c.env, backgroundOf(c));
    return reply(c, await s.auth.challenge(input.data.address, new URL(c.req.url).host));
  });
  api.post("/auth/siws/verify", async (c) => {
    const input = SiwsVerify.safeParse(await body(c));
    if (!input.success) return c.json(errorBody(inputError(input.error)), 400);
    const s = await servicesFor(c.env, backgroundOf(c));
    return reply(c, await s.auth.signIn(input.data.nonce, input.data.signature, firstSource(input.data.source)));
  });
  api.post("/auth/dev", async (c) => reply(c, await (await servicesFor(c.env, backgroundOf(c))).auth.devKey()));

  // Plus one on a daily total (SPEC.md "Growth numbers"). Always 204, so a failed count breaks no
  // page (MN-GR-4). Nothing of the request is logged (MN-GR-1).
  api.post("/visit", async (c) => {
    try {
      const text = await c.req.text();
      if (text.length <= 1_024) await (await servicesFor(c.env, backgroundOf(c))).growth.visit(JSON.parse(text));
    } catch {
      // Not counted.
    }
    return c.body(null, 204);
  });

  // Sign-in with GitHub or Google (src/service/oauth.ts). The callback sends the browser back to
  // the sign-in page with a single-use ticket in the fragment, which never reaches a server; the
  // page swaps it for a key with POST /auth/oauth/redeem.
  const callbackUri = (c: Context, provider: string): string => `${new URL(c.req.url).origin}/api/v1/auth/oauth/${provider}/callback`;
  const backToSignIn = (c: Context, fragment: string): Response => {
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer");
    return c.redirect(`/app/sign-in#${fragment}`, 302);
  };
  api.get("/auth/providers", async (c) => {
    const s = (await servicesFor(c.env, backgroundOf(c))).oauth;
    // The same for everyone, and changed only by a deploy.
    c.header("cache-control", "public, max-age=300, stale-while-revalidate=3600");
    return c.json({ ok: true, data: { providers: s.enabled(), privy_app_id: s.privyApp() } });
  });
  const PrivyToken = z.strictObject({ token: z.string().min(20).max(4_096), source: z.unknown().optional() });
  api.post("/auth/privy", async (c) => {
    const input = PrivyToken.safeParse(await body(c));
    if (!input.success) return c.json(errorBody(inputError(input.error)), 400);
    return reply(c, await (await servicesFor(c.env, backgroundOf(c))).oauth.privy(input.data.token, firstSource(input.data.source)));
  });
  api.get("/auth/oauth/:provider/start", async (c) => {
    const provider = c.req.param("provider");
    const r = await (await servicesFor(c.env, backgroundOf(c))).oauth.start(provider, callbackUri(c, provider));
    if (!r.ok) return backToSignIn(c, "oauth_error=unavailable");
    c.header("cache-control", "no-store");
    return c.redirect(r.value.url, 302);
  });
  const OAuthCallback = z.object({ code: z.string().min(1).max(2000), state: z.string().regex(/^[0-9a-f]{32}$/) });
  api.get("/auth/oauth/:provider/callback", async (c) => {
    const provider = c.req.param("provider");
    // The person declined, or the provider failed: no code comes back.
    if (c.req.query("error") !== undefined) return backToSignIn(c, "oauth_error=declined");
    const q = OAuthCallback.safeParse({ code: c.req.query("code"), state: c.req.query("state") });
    if (!q.success) return backToSignIn(c, "oauth_error=refused");
    const r = await (await servicesFor(c.env, backgroundOf(c))).oauth.callback(provider, q.data.state, q.data.code, callbackUri(c, provider));
    return backToSignIn(c, r.ok ? `ticket=${r.value.ticket}` : "oauth_error=refused");
  });
  const Redeem = z.strictObject({ ticket: z.string().regex(/^[0-9a-f]{64}$/) });
  api.post("/auth/oauth/redeem", async (c) => {
    const input = Redeem.safeParse(await body(c));
    if (!input.success) return c.json(errorBody(inputError(input.error)), 400);
    return reply(c, await (await servicesFor(c.env, backgroundOf(c))).oauth.redeem(input.data.ticket));
  });

  // MN-SD-7: the public share link. GET only, by an unguessable id, and the reply is the
  // findings body alone: no key, no user, no other study.
  api.get("/share/:id", async (c) => reply(c, await (await servicesFor(c.env, backgroundOf(c))).studies.shared(c.req.param("id"))));

  // Garuda's published tiers, readable without an account.
  api.get("/programs", async (c) => {
    const r = await (await servicesFor(c.env, backgroundOf(c))).execution.programs();
    // Only a good, current answer may be kept by browsers: a kept failure outlives its cause.
    const current = r.ok && z.object({ current: z.literal(true) }).safeParse(r.value).success;
    c.header("cache-control", current ? "public, max-age=300, stale-while-revalidate=600" : "no-store");
    return reply(c, r);
  });

  // Where people can trade and how to open an account there.
  api.get("/venues", async (c) => reply(c, { ok: true, value: (await servicesFor(c.env, backgroundOf(c))).execution.venues() }));

  // Promo callouts that are on right now. Empty unless the server flag is on and the clock is
  // inside the callout's window (MN-PC-1).
  api.get("/promos", async (c) => {
    c.header("cache-control", "no-store");
    return reply(c, { ok: true, value: (await servicesFor(c.env, backgroundOf(c))).promos.list() });
  });

  // The leaderboard: results only, readable without an account (MN-LB-1).
  api.get("/leaderboard", async (c) => {
    const board = await (await servicesFor(c.env, backgroundOf(c))).listings.board();
    // Asked for again each time: someone who just listed theirs looks for it here.
    c.header("cache-control", "no-cache");
    return reply(c, { ok: true, value: board });
  });

  // Public profiles, readable without an account. Never kept by a browser or a cache, so going
  // private counts from the next request (MN-PR-1).
  api.get("/people/:handle", async (c) => {
    c.header("cache-control", "no-store");
    return reply(c, await (await servicesFor(c.env, backgroundOf(c))).people.page(c.req.param("handle")));
  });
  api.get("/people/:handle/picture", async (c) => {
    c.header("cache-control", "no-store");
    const jpeg = await (await servicesFor(c.env, backgroundOf(c))).people.picture(c.req.param("handle"));
    if (jpeg === null) return c.json(errorBody({ code: "not_found", message: "there is no public picture here" }), 404);
    return c.body(new Uint8Array(jpeg).buffer, 200, { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
  });

  // Telegram's bot webhook: links a chat when the user sends "/start CODE". Telegram retries
  // on errors, so it always gets 200; the service checks the secret token header.
  const TelegramUpdate = z.object({ message: z.object({ chat: z.object({ id: z.number().int() }), text: z.string().max(200) }).optional() });
  api.post("/telegram/webhook", async (c) => {
    const update = TelegramUpdate.safeParse(await body(c));
    const message = update.success ? update.data.message : undefined;
    if (message !== undefined) {
      const s = await servicesFor(c.env, backgroundOf(c));
      await s.notify.telegramStart(c.req.header("x-telegram-bot-api-secret-token") ?? null, String(message.chat.id), message.text);
    }
    return c.json({ ok: true });
  });

  // Everything below needs a key.
  api.use("*", async (c, next) => {
    const services = await servicesFor(c.env, backgroundOf(c));
    const auth = await services.auth.authenticate(c.req.header("authorization") ?? null);
    if (!auth.ok) return c.json(errorBody(auth.error), 401);
    c.set("caller", auth.value);
    c.set("services", services);
    await next();
    return undefined;
  });

  const ctx = (c: Context<Env>): OpContext => ({ services: c.get("services"), caller: c.get("caller"), agent: "http" });
  // Every keyed response carries the key's remaining quota, read after the call so it
  // reflects a run the call just started.
  const send = async (c: Context<Env>, r: Result<unknown>) => {
    const quota = await c.get("services").runs.quota(c.get("caller").keyId);
    return r.ok ? c.json({ ok: true, data: jsonSafe(r.value), quota }) : c.json({ ...errorBody(r.error), quota }, STATUS[r.error.code]);
  };
  const run = async (c: Context<Env>, name: string, input: unknown) => {
    const o = operation(name);
    if (o === undefined) return send(c, { ok: false, error: { code: "not_found", message: `no tool ${name}`, fix: "GET /api/v1/tools lists them" } });
    return send(c, await o.call(ctx(c), input));
  };

  api.post("/tools/:name", async (c) => run(c, c.req.param("name"), await body(c)));

  // Read routes for the web app, over the same operations.
  api.get("/tapes", (c) => run(c, "list_tapes", {}));
  api.get("/pools", (c) => run(c, "list_pools", {}));
  api.get("/pools/:pool", (c) => run(c, "get_market", { pool: c.req.param("pool") }));
  api.get("/strategies", (c) => run(c, "list_strategies", {}));
  api.get("/strategies/:ref", (c) => run(c, "get_strategy", { strategy: c.req.param("ref") }));
  api.get("/scenarios", (c) => run(c, "list_scenarios", {}));
  api.get("/runs", (c) => run(c, "list_runs", {}));
  api.post("/runs", async (c) => run(c, "start_run", await body(c)));
  api.get("/runs/:id", (c) => run(c, "get_report", { run: c.req.param("id"), detail: c.req.query("detail") ?? "standard" }));
  api.get("/runs/:id/explain", (c) => run(c, "explain_run", { run: c.req.param("id") }));
  api.get("/runs/:id/timeline", (c) => run(c, "get_timeline", { run: c.req.param("id") }));
  api.post("/keys", async (c) => {
    const label = await body(c);
    const name = typeof label === "object" && label !== null && "label" in label && typeof label.label === "string" ? label.label.slice(0, 60) : "key";
    const issued = await c.get("services").auth.addKey(c.get("caller").userId, name);
    return send(c, { ok: true, value: { key_id: issued.keyId, key: issued.key, note: "shown once; store it now" } });
  });
  api.delete("/keys/:id", async (c) => send(c, await c.get("services").auth.revokeKey(c.get("caller").userId, c.req.param("id"))));

  // Profile and portfolio (SPEC.md "Profiles and portfolio"): private reads and one private edit.
  api.get("/profile", (c) => {
    c.header("cache-control", "no-store");
    return run(c, "get_profile", {});
  });
  api.put("/profile", async (c) => {
    c.header("cache-control", "no-store");
    return run(c, "update_profile", await body(c));
  });
  api.get("/portfolio", (c) => {
    c.header("cache-control", "no-store");
    return run(c, "get_portfolio", {});
  });
  api.get("/portfolio/curves", async (c) => {
    c.header("cache-control", "no-store");
    return send(c, { ok: true, value: await c.get("services").portfolio.curves(c.get("caller").userId) });
  });
  // Being public and the picture are the person's own acts, so they are here and not in the tool
  // table (MN-PR-6).
  api.put("/profile/visibility", async (c) => {
    c.header("cache-control", "no-store");
    const input = VisibilityInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").profile.setVisibility(c.get("caller").userId, input.data.visibility));
  });
  api.get("/profile/picture", async (c) => {
    c.header("cache-control", "no-store");
    return send(c, { ok: true, value: { picture: await c.get("services").profile.picture(c.get("caller").userId) } });
  });
  api.put("/profile/picture", async (c) => {
    c.header("cache-control", "no-store");
    const input = PictureInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").profile.setPicture(c.get("caller").userId, input.data.picture));
  });
  api.delete("/profile/picture", async (c) => {
    c.header("cache-control", "no-store");
    return send(c, { ok: true, value: await c.get("services").profile.removePicture(c.get("caller").userId) });
  });

  // Venue execution. Connections, the sign-up step and live starts are here and not in the tool
  // table, so no MCP tool reaches them (MN-EX-7).
  api.get("/venue/markets", (c) => run(c, "list_venue_markets", {}));
  api.get("/playbooks", (c) => run(c, "list_playbooks", {}));
  api.get("/playbooks/:ref", (c) => run(c, "get_playbook", { playbook: c.req.param("ref") }));
  api.get("/deployments", (c) => run(c, "list_deployments", {}));
  api.get("/deployments/:id", (c) => run(c, "get_deployment", { deployment: c.req.param("id") }));
  api.get("/venue/connections", async (c) => send(c, { ok: true, value: await c.get("services").execution.connections(c.get("caller").userId) }));
  api.post("/venue/connections", async (c) => {
    const input = ConnectionInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").execution.connect(c.get("caller").userId, input.data));
  });
  api.get("/venue/accounts/:id", async (c) => send(c, await c.get("services").execution.account(c.get("caller").userId, c.req.param("id"))));
  api.delete("/venue/connections/:id", async (c) => send(c, await c.get("services").execution.disconnect(c.get("caller").userId, c.req.param("id"))));
  api.post("/venue/signup", async (c) => send(c, await c.get("services").execution.stateSignup(c.get("caller").userId)));
  api.post("/deployments/live", async (c) => {
    const input = StartLiveInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").execution.startLive(c.get("caller").userId, input.data));
  });

  // Raising a running strategy's size is the person's own act, so it is here and not in the tool table (MN-KS-2).
  api.post("/deployments/:id/size", async (c) => {
    const given = z.strictObject({ risk_bps: z.number() }).safeParse(await body(c));
    const input = ResizeInput.safeParse({ deployment: c.req.param("id"), risk_bps: given.data?.risk_bps });
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").execution.resize(c.get("caller").userId, input.data, true));
  });

  // Hedges. Opening and closing one is the person's own act, so neither is in the tool table (MN-HG-1).
  api.get("/hedges", async (c) => send(c, await c.get("services").hedges.list(c.get("caller").userId)));
  api.post("/hedges", async (c) => {
    const input = OpenHedgeInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").hedges.open(c.get("caller").userId, input.data));
  });
  api.post("/hedges/:id/close", async (c) => {
    const input = HedgeRef.safeParse({ hedge: c.req.param("id") });
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").hedges.close(c.get("caller").userId, input.data.hedge));
  });

  // Token hunts. Going live and answering a request to trade are the person's own acts, so they
  // are here and not in the tool table (MN-PF-3).
  const HuntId = idSchema("hunt");
  const AskId = idSchema("ask");
  // A Solana transaction is at most 1,232 bytes.
  const SignedTrade = z.strictObject({ transaction: z.string().min(88).max(1_700) });
  api.get("/hunts", (c) => run(c, "list_token_hunts", {}));
  api.get("/hunts/:id", (c) => run(c, "get_token_hunt", { hunt: c.req.param("id") }));
  api.post("/hunts/live", async (c) => {
    const input = LiveHuntInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").hunts.startLive(c.get("caller").userId, input.data));
  });
  api.post("/hunts/:id/asks/:ask/:act", async (c) => {
    const at = z.object({ id: HuntId, ask: AskId, act: z.enum(["build", "relay", "confirm", "decline"]) }).safeParse(c.req.param());
    if (!at.success) return send(c, { ok: false, error: inputError(at.error) });
    const { id, ask, act } = at.data;
    const user = c.get("caller").userId;
    const hunts = c.get("services").hunts;
    if (act === "build") return send(c, await hunts.build(user, id, ask));
    if (act === "decline") return send(c, await hunts.decline(user, id, ask));
    if (act === "relay") {
      const signed = SignedTrade.safeParse(await body(c));
      return send(c, signed.success ? await hunts.relay(user, id, ask, signed.data.transaction) : { ok: false, error: inputError(signed.error) });
    }
    const input = AnswerAskInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await hunts.confirm(user, id, ask, input.data.signature));
  });

  // Prices to draw, and the candle store as CSV.
  const ChartQuery = z.object({ symbol: z.string(), timeframe: z.string().optional(), bars: z.coerce.number().optional(), to: z.coerce.number().optional(), levels: z.enum(["0", "1"]).transform((v) => v === "1").optional() });
  api.get("/chart", async (c) => {
    const q = ChartQuery.pipe(CandlesInput).safeParse(c.req.query());
    if (!q.success) return send(c, { ok: false, error: inputError(q.error) });
    return send(c, await c.get("services").execution.chart(q.data, true));
  });
  api.get("/candles", async (c) => send(c, { ok: true, value: await c.get("services").execution.stored() }));
  const CsvQuery = z.object({ volume: z.enum(["0", "1"]).default("0"), symbol: z.string().regex(/^[A-Z0-9]{1,16}$/), timeframe: z.enum(TIMEFRAMES), from: z.coerce.number().int().min(0).default(0), to: z.coerce.number().int().min(0).default(Number.MAX_SAFE_INTEGER) });
  api.get("/candles/:symbol/:timeframe", (c) => {
    const q = CsvQuery.safeParse({ ...c.req.query(), symbol: c.req.param("symbol"), timeframe: c.req.param("timeframe") });
    if (!q.success) return send(c, { ok: false, error: inputError(q.error) });
    const rows = c.get("services").execution.csv(q.data.symbol, q.data.timeframe, q.data.from, q.data.to, q.data.volume === "1");
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(out) {
        const next = await rows.next();
        if (next.done === true) out.close();
        else out.enqueue(encoder.encode(next.value));
      },
    });
    return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="cognis-${q.data.symbol}-${q.data.timeframe}.csv"` } });
  });

  // Listing, buying and letting people in are the person's own acts: web only, no tool.
  const listingId = (c: Context<Env>) => idSchema("list").safeParse(c.req.param("id"));
  api.get("/listings/mine", async (c) => send(c, { ok: true, value: await c.get("services").listings.mine(c.get("caller").userId) }));
  api.post("/listings", async (c) => {
    const input = ListInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").listings.list(c.get("caller").userId, input.data));
  });
  api.delete("/listings/:id", async (c) => {
    const id = listingId(c);
    return send(c, id.success ? await c.get("services").listings.withdraw(c.get("caller").userId, id.data) : { ok: false, error: inputError(id.error) });
  });
  api.post("/listings/:id/ask", async (c) => {
    const id = listingId(c);
    if (!id.success) return send(c, { ok: false, error: inputError(id.error) });
    const input = AskInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").listings.ask(c.get("caller").userId, id.data, input.data.note));
  });
  api.post("/listings/:id/check", async (c) => {
    const id = listingId(c);
    return send(c, id.success ? await c.get("services").listings.check(c.get("caller").userId, id.data) : { ok: false, error: inputError(id.error) });
  });
  api.post("/listings/:id/answer", async (c) => {
    const id = listingId(c);
    if (!id.success) return send(c, { ok: false, error: inputError(id.error) });
    const input = AnswerInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").listings.answer(c.get("caller").userId, id.data, input.data));
  });

  // The in-app inbox and notification settings.
  const Since = z.object({ since: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(200).default(50) });
  api.get("/inbox", async (c) => {
    const q = Since.safeParse(c.req.query());
    if (!q.success) return send(c, { ok: false, error: inputError(q.error) });
    return send(c, { ok: true, value: await c.get("services").notify.inbox(c.get("caller").userId, q.data.since, q.data.limit) });
  });
  // Live inbox over server-sent events. Workers cannot hold a socket open forever, so the
  // stream polls for up to `max_s` seconds and ends; EventSource reconnects with Last-Event-ID
  // (the newest created_at it saw), so nothing is missed or repeated across reconnects.
  const StreamQuery = z.object({ since: z.coerce.number().int().min(0).default(0), max_s: z.coerce.number().int().min(0).max(55).default(55) });
  const POLL_MS = 3_000;
  api.get("/inbox/stream", async (c) => {
    const q = StreamQuery.safeParse(c.req.query());
    if (!q.success) return send(c, { ok: false, error: inputError(q.error) });
    const resumeAt = /^[0-9]{1,15}$/.test(c.req.header("last-event-id") ?? "") ? Number(c.req.header("last-event-id")) : null;
    const userId = c.get("caller").userId;
    const notify = c.get("services").notify;
    return streamSSE(c, async (stream) => {
      let since = resumeAt === null ? q.data.since : resumeAt + 1;
      const rounds = Math.max(1, Math.floor((q.data.max_s * 1000) / POLL_MS));
      for (let round = 0; round < rounds && !stream.aborted; round += 1) {
        const items = (await notify.inbox(userId, since, 50)).reverse();
        for (const n of items) await stream.writeSSE({ event: "notification", id: String(n.created_at), data: JSON.stringify(n) });
        const last = items.at(-1);
        if (last !== undefined) since = last.created_at + 1;
        if (round + 1 < rounds) await stream.sleep(POLL_MS);
      }
    });
  });
  // Your own running strategies, as they happen. The same shape as the inbox's: it ends after
  // `max_s` seconds, and the reader comes back with Last-Event-ID and misses nothing (MN-WL-6).
  api.get("/stream", async (c) => {
    const seen = c.req.header("last-event-id") ?? "";
    const q = RunStreamQuery.safeParse({ ...c.req.query(), ...(/^[0-9]{1,15}$/.test(seen) ? { after: seen } : {}) });
    if (!q.success) return send(c, { ok: false, error: inputError(q.error) });
    const { userId } = c.get("caller");
    const { stream: runs } = c.get("services");
    const may = await runs.allowed(userId, q.data.run);
    if (!may.ok) return send(c, may);
    return streamSSE(c, async (stream) => {
      for await (const e of runs.events(userId, q.data, (ms) => stream.sleep(ms))) {
        if (stream.aborted) return;
        await stream.writeSSE({ event: e.event, data: JSON.stringify(jsonSafe(e.data)), ...("id" in e ? { id: String(e.id) } : {}) });
      }
    });
  });
  api.post("/inbox/:id/read", async (c) => send(c, await c.get("services").notify.markRead(c.get("caller").userId, c.req.param("id"))));
  api.get("/channels", async (c) => send(c, { ok: true, value: await c.get("services").notify.channels(c.get("caller").userId) }));
  api.put("/channels/webhook", async (c) => {
    const input = WebhookInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, { ok: true, value: await c.get("services").notify.setWebhook(c.get("caller").userId, input.data.url, input.data.min_severity) });
  });
  api.post("/channels/telegram", async (c) => send(c, { ok: true, value: await c.get("services").notify.telegramCode(c.get("caller").userId) }));
  // For staff only, and no tool. Anyone else gets what a page that does not exist gets (MN-GR-2).
  api.get("/growth", async (c) => {
    const { userId } = c.get("caller");
    const { growth } = c.get("services");
    if (!growth.isStaff(userId)) return c.notFound();
    c.header("cache-control", "no-store");
    return send(c, await growth.report(userId, c.req.query()));
  });
  api.get("/agents", async (c) => send(c, { ok: true, value: await c.get("services").agents.list(c.get("caller").userId) }));

  // This browser's push address: it is taken in, used and removed, and never given back (MN-PH-2).
  api.get("/push", async (c) => send(c, { ok: true, value: await c.get("services").push.state(c.get("caller").userId) }));
  api.post("/push/devices", async (c) => {
    const input = DeviceInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").push.add(c.get("caller").userId, input.data));
  });
  api.post("/push/devices/remove", async (c) => {
    const input = EndpointInput.safeParse(await body(c));
    if (!input.success) return send(c, { ok: false, error: inputError(input.error) });
    return send(c, await c.get("services").push.remove(c.get("caller").userId, input.data));
  });
  api.delete("/channels/:kind", async (c) => {
    const kind = z.enum(["telegram", "webhook", "push"]).safeParse(c.req.param("kind"));
    if (!kind.success) return send(c, { ok: false, error: inputError(kind.error) });
    return send(c, await c.get("services").notify.removeChannel(c.get("caller").userId, kind.data));
  });

  app.route("/api/v1", api);

  app.all("/mcp", async (c) => {
    const s = await servicesFor(c.env, backgroundOf(c));
    const auth = await s.auth.authenticate(c.req.header("authorization") ?? null);
    if (!auth.ok) return c.json(errorBody(auth.error), 401);
    // Read from a copy: the transport reads the request itself.
    const message: unknown = c.req.method === "POST" ? await c.req.raw.clone().json().catch(() => null) : null;
    return handleMcp(c.req.raw, { services: s, caller: auth.value, agent: await s.agents.nameOf(auth.value, message) });
  });

  app.onError((err, c) => {
    console.error("unhandled", err instanceof Error ? err.message : "unknown error");
    return c.json(errorBody({ code: "internal", message: "internal error" }), 500);
  });
  return app;
}
