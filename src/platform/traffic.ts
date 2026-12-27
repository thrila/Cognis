import type { RateLimit } from "@cloudflare/workers-types";
import { sha256Hex } from "./hash.js";

// How much one caller may ask for (MN-API-5). Cloudflare counts, near the visitor and not exactly.

export type Allow = (caller: string) => Promise<boolean>;

/** A missing or failing counter lets the request through: a limit must not take the site down. */
export const allowBy = (limit: RateLimit | undefined): Allow => async (caller) => {
  if (limit === undefined) return true;
  try {
    return (await limit.limit({ key: caller })).success;
  } catch {
    return true;
  }
};

/**
 * Who is asking. An agent's requests can come from an address it shares with every other agent of
 * its kind, so /mcp counts by key, hashed; everything else counts by address.
 */
export async function callerOf(path: string, authorization: string | null, address: string | null): Promise<string> {
  if (path.startsWith("/mcp") && authorization !== null) return `key ${await sha256Hex(authorization)}`;
  return `address ${address ?? "unknown"}`;
}

/** The answer to a caller who is over a limit, or null to go on. */
export async function tooMany(request: Request, signIn: Allow, all: Allow): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const who = await callerOf(path, request.headers.get("authorization"), request.headers.get("cf-connecting-ip"));
  // Telegram sends every chat's messages from a few addresses, and checks itself with a secret.
  if (path === "/api/v1/telegram/webhook") return null;
  if ((!path.startsWith("/api/v1/auth/") || (await signIn(who))) && (await all(who))) return null;
  const error = { code: "limit_reached", message: "too many requests", fix: "wait a minute and try again" };
  return Response.json({ ok: false, error }, { status: 429, headers: { "retry-after": "60" } });
}
