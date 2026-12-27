import { z } from "zod";
import type { Fetch } from "./oauth.js";

// Privy's access tokens, checked with the keys Privy publishes for our app (SPEC.md "Sign-in with
// Privy"). A token is a JWT signed with ES256: its header names the key, and its body says who it
// is for and until when. Nothing in it is believed before the signature is.

const Header = z.object({ alg: z.literal("ES256"), kid: z.string().min(1).max(200) });
const Claims = z.object({ iss: z.literal("privy.io"), aud: z.union([z.string(), z.array(z.string())]), sub: z.string().regex(/^did:privy:[a-z0-9]{10,60}$/), exp: z.number(), iat: z.number() });
const Keys = z.object({ keys: z.array(z.object({ kid: z.string(), kty: z.literal("EC"), crv: z.literal("P-256"), x: z.string(), y: z.string() })).max(20) });

/** Privy changes keys rarely; an unknown key asks again, but at most this often. */
const ASK_AGAIN_MS = 60_000;
/** Kept keys are asked for again after this long, so a withdrawn one stops working. */
const KEEP_MS = 6 * 60 * 60_000;
/** Clocks may differ by this much. */
const LEEWAY_MS = 30_000;

export interface PrivyTokens {
  readonly appId: string;
  /** The person's Privy id when the token is good, null when it is not. Throws when the keys cannot be read. */
  subject(token: string, now: number): Promise<string | null>;
}

const bytes = (text: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
};
const parsed = (part: string): unknown => {
  const b = bytes(part);
  try {
    return b === null ? null : JSON.parse(new TextDecoder().decode(b));
  } catch {
    return null;
  }
};

class Tokens implements PrivyTokens {
  private keys = new Map<string, CryptoKey>();
  private askedAt = -Infinity;

  constructor(
    readonly appId: string,
    private readonly web: Fetch,
  ) {}

  private async key(kid: string, now: number): Promise<CryptoKey | null> {
    const kept = this.keys.get(kid);
    const age = now - this.askedAt;
    if (kept !== undefined && age < KEEP_MS) return kept;
    if (kept === undefined && age < ASK_AGAIN_MS) return null;
    const res = await this.web(`https://auth.privy.io/api/v1/apps/${this.appId}/jwks.json`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    const { keys } = Keys.parse(await res.json());
    const read = await Promise.all(keys.map(async (k) => [k.kid, await crypto.subtle.importKey("jwk", { kty: k.kty, crv: k.crv, x: k.x, y: k.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])] as const));
    this.keys = new Map(read);
    this.askedAt = now;
    return this.keys.get(kid) ?? null;
  }

  async subject(token: string, now: number): Promise<string | null> {
    const [head = "", body = "", mark = "", more] = token.split(".");
    if (more !== undefined) return null;
    const header = Header.safeParse(parsed(head));
    const signature = bytes(mark);
    if (!header.success || signature === null) return null;
    const key = await this.key(header.data.kid, now);
    if (key === null) return null;
    if (!(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, new TextEncoder().encode(`${head}.${body}`)))) return null;
    const claims = Claims.safeParse(parsed(body));
    if (!claims.success) return null;
    const { aud, exp, iat, sub } = claims.data;
    const ours = typeof aud === "string" ? aud === this.appId : aud.includes(this.appId);
    return ours && now < exp * 1_000 + LEEWAY_MS && now > iat * 1_000 - LEEWAY_MS ? sub : null;
  }
}

export const newPrivyTokens = (appId: string, web: Fetch): PrivyTokens => new Tokens(appId, web);
