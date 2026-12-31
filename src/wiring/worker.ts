import type { ExecutionContext, MessageBatch, ScheduledController } from "@cloudflare/workers-types";
import { z } from "zod";
import { newHttpApp } from "../controller/http.js";
import { idSchema } from "../model/ids.js";
import { randomHex } from "../platform/entropy.js";
import { sameSecret } from "../platform/hash.js";
import { pageFor, type Files } from "../platform/pages.js";
import { isPicture } from "../platform/share-tags.js";
import { allowBy, tooMany } from "../platform/traffic.js";
import { sharePicture } from "./share-picture.js";
import { Bindings, checkAlerts, deliveryFor, marketStoreFor, servicesFor, wakeExecutor } from "./services.js";

// The Worker's entry points: HTTP (API, MCP, the recorder's admin route), the notification
// queue and the delivery sweeper cron. Services are built in ./services.ts.

export { KeyLimitsObject as KeyLimits } from "../do/key-limits.js";
export { RecorderObject as Recorder } from "./recorder-object.js";
export { ExecutorObject as Executor } from "./executor-object.js";

const app = newHttpApp(servicesFor);

const ADMIN_PATH = "/admin/recorder";

/**
 * POST /admin/recorder with "Authorization: Bearer <RECORDER_ADMIN_TOKEN>" and a body of
 * {"op":"start"|"status"|"stop", ...}: starts, inspects or stops the one tape recorder. Closed
 * (404) unless the token secret is set, so a deploy without it exposes nothing.
 */
async function adminRecorder(request: Request, env: unknown): Promise<Response> {
  const parsed = Bindings.safeParse(env);
  const token = parsed.success ? parsed.data.RECORDER_ADMIN_TOKEN : undefined;
  const ns = parsed.success ? parsed.data.RECORDER : undefined;
  if (token === undefined || ns === undefined) return new Response("not found", { status: 404 });
  if (request.method !== "POST") return new Response("method not allowed", { status: 405, headers: { allow: "POST" } });
  const presented = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  if (!(await sameSecret(presented, token))) return Response.json({ error: "unauthorized" }, { status: 401 });
  const stub = ns.get(ns.idFromName("recorder"));
  const res = await stub.fetch("https://recorder/", { method: "POST", body: await request.text() });
  return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json" } });
}

/** 429 for a caller over its limit, before anything reads the database (MN-API-5). */
async function refusal(request: Request, env: unknown): Promise<Response | null> {
  const parsed = Bindings.safeParse(env);
  if (!parsed.success) return null;
  return tooMany(request, allowBy(parsed.data.AUTH_LIMIT), allowBy(parsed.data.API_LIMIT));
}

/** The site's built files, as the plain web's Response rather than Cloudflare's own type of it. */
function filesOf(env: unknown): Files | undefined {
  const assets = Bindings.safeParse(env).data?.ASSETS;
  if (assets === undefined) return undefined;
  return {
    fetch: async (url, init) => {
      const r = await assets.fetch(url, init);
      // "Not changed" (304) must have no body at all, not an empty one.
      return new Response(r.body === null ? null : await r.arrayBuffer(), { status: r.status, headers: [...r.headers] });
    },
  };
}

const QueueJob = z.object({ notification_id: idSchema("ntf"), channel: z.enum(["telegram", "webhook", "push"]) });

export default {
  async fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (isPicture(pathname)) return (await refusal(request, env)) ?? sharePicture(request, env, filesOf(env));
    const page = await pageFor(request, filesOf(env));
    if (page !== null) return page;
    if (pathname === ADMIN_PATH) return adminRecorder(request, env);
    return (await refusal(request, env)) ?? app.fetch(request, env, ctx);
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
    // The executor wakes itself while deployments run; this starts it again if it ever stops.
    const parsed = Bindings.safeParse(env);
    if (parsed.success) ctx.waitUntil(wakeExecutor(parsed.data).catch((e: unknown) => console.error("executor wake failed", e instanceof Error ? e.message : "")));
    // Six of the thirty requests a minute Garuda allows; the executor needs the others.
    if (parsed.success) ctx.waitUntil(marketStoreFor(parsed.data).fill(20).catch((e: unknown) => console.error("candle fill failed", e instanceof Error ? e.message : "")));
    if (parsed.success) ctx.waitUntil(checkAlerts(parsed.data).catch((e: unknown) => console.error("alert check failed", e instanceof Error ? e.message : "")));
    return Promise.resolve();
  },
};
