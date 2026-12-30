import type { Sender } from "./senders.js";

// Push to browsers: the body encrypted for one device (RFC 8291, aes128gcm of RFC 8188) and the
// request signed with this server's key pair (VAPID, RFC 8292). Web Crypto only.

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (s: string): Bytes => Uint8Array.from(new TextEncoder().encode(s));
const join = (...parts: readonly Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
export const toUrl64 = (b: Bytes): string => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
/** Null when it is not base64url. */
export function fromUrl64(s: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(s)) return null;
  try {
    return Uint8Array.from(atob(s.replaceAll("=", "").replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const PUBLIC_BYTES = 65;
const AUTH_BYTES = 16;
const RECORD_BYTES = 4_096;
/** The most text one push can carry: the record less its tag and the byte that ends the text. */
const MOST = RECORD_BYTES - 17 - 86;

/** The push services browsers use. Anything else would let a user aim our requests anywhere (MN-PH-1). */
const HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/];
export function isPushEndpoint(text: string): boolean {
  if (text.length > 1_000 || !URL.canParse(text)) return false;
  const url = new URL(text);
  return url.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && HOSTS.some((h) => h.test(url.hostname));
}
export const isDeviceKey = (p256dh: string, auth: string): boolean => {
  const key = fromUrl64(p256dh);
  return key?.length === PUBLIC_BYTES && key[0] === 4 && fromUrl64(auth)?.length === AUTH_BYTES;
};

const curve = { name: "ECDH", namedCurve: "P-256" } as const;
async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** A P-256 key pair as Web Crypto takes it, from its two base64url halves. */
function jwkOf(publicKey: string, privateKey: string): JsonWebKey {
  const pub = fromUrl64(publicKey);
  if (pub?.length !== PUBLIC_BYTES || fromUrl64(privateKey)?.length !== 32) throw new Error("the push key pair is not a P-256 one");
  return { kty: "EC", crv: "P-256", x: toUrl64(pub.slice(1, 33)), y: toUrl64(pub.slice(33)), d: privateKey.replaceAll("=", "") };
}

export interface OneTime {
  readonly salt: Bytes;
  readonly publicKey: string;
  readonly privateKey: string;
}
async function oneTime(): Promise<OneTime> {
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
  if (!("publicKey" in pair)) throw new Error("no key pair");
  const [raw, jwk] = await Promise.all([crypto.subtle.exportKey("raw", pair.publicKey), crypto.subtle.exportKey("jwk", pair.privateKey)]);
  if (!(raw instanceof ArrayBuffer) || !("d" in jwk) || jwk.d === undefined) throw new Error("the key pair cannot be read");
  return { salt: crypto.getRandomValues(new Uint8Array(16)), publicKey: toUrl64(new Uint8Array(raw)), privateKey: jwk.d };
}

/** The body for one device. `once` is only given by the test that checks RFC 8291's own example. */
export async function sealPush(text: string, device: { p256dh: string; auth: string }, once?: OneTime): Promise<Bytes> {
  const [theirs, auth, plain] = [fromUrl64(device.p256dh), fromUrl64(device.auth), utf8(text)];
  if (theirs === null || auth === null || !isDeviceKey(device.p256dh, device.auth)) throw new Error("the device's keys are not valid");
  if (plain.length > MOST) throw new Error("the push is too long");
  const { salt, publicKey, privateKey } = once ?? (await oneTime());
  const ours = fromUrl64(publicKey);
  if (ours === null) throw new Error("no key pair");
  const [mine, peer] = await Promise.all([crypto.subtle.importKey("jwk", jwkOf(publicKey, privateKey), curve, false, ["deriveBits"]), crypto.subtle.importKey("raw", theirs, curve, false, [])]);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, mine, 256));
  const secret = await hkdf(auth, shared, join(utf8("WebPush: info\0"), theirs, ours), 32);
  const [bits, nonce] = await Promise.all([hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16), hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12)]);
  const key = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(plain, Uint8Array.of(2))));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD_BYTES);
  return join(salt, size, Uint8Array.of(ours.length), ours, body);
}

export interface VapidKeys {
  readonly publicKey: string;
  readonly privateKey: string;
  /** Who runs this server, for the push service to reach: its own address. */
  readonly subject: string;
}
/** The Authorization header for one push service. */
export async function vapidHeader(endpoint: string, keys: VapidKeys, now: number): Promise<string> {
  const part = (v: object): string => toUrl64(utf8(JSON.stringify(v)));
  const text = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })}`;
  const key = await crypto.subtle.importKey("jwk", jwkOf(keys.publicKey, keys.privateKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(text)));
  return `vapid t=${text}.${toUrl64(signature)}, k=${keys.publicKey.replaceAll("=", "")}`;
}

export interface PushTargets {
  list(userId: string): Promise<{ id: string; endpoint: string; p256dh: string; auth: string }[]>;
  remove(userId: string, id: string): Promise<unknown>;
}
export type PushFetch = (url: string, init: { method: string; headers: Record<string, string>; body: Bytes; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/**
 * One notification to every device of a user. It counts as sent once any device took it: a retry
 * would reach that one again, where the same tag replaces the first. A device whose service says it
 * is gone is forgotten.
 */
export const newPushSender = (devices: PushTargets, keys: VapidKeys, fetchFn: PushFetch, now: () => number): Sender => ({
  send: async (t, message, deadline) => {
    const all = (await devices.list(t.target)).filter((d) => isPushEndpoint(d.endpoint));
    if (all.length === 0) throw new Error("no device has push on");
    const text = JSON.stringify({ id: message.id, title: message.title, body: message.body, severity: message.severity, label: message.label, at: message.created_at });
    const signal = AbortSignal.timeout(Math.max(1, deadline - now()));
    const said = await Promise.all(
      all.map(async (d): Promise<string> => {
        try {
          const [body, authorization] = await Promise.all([sealPush(text, d), vapidHeader(d.endpoint, keys, now())]);
          const res = await fetchFn(d.endpoint, { method: "POST", headers: { authorization, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: message.severity === "info" ? "normal" : "high" }, body, signal });
          if (res.status === 404 || res.status === 410) await devices.remove(t.target, d.id);
          return res.ok ? "ok" : `push answered ${String(res.status)}`;
        } catch (e) {
          return e instanceof Error ? e.message : "push failed";
        }
      }),
    );
    if (!said.includes("ok")) throw new Error(said[0] ?? "push failed");
  },
});
