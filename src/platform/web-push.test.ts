import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fromUrl64, isDeviceKey, isPushEndpoint, newPushSender, sealPush, toUrl64, vapidHeader, type PushFetch } from "./web-push.js";

// RFC 8291, section 5: its own keys, salt and result.
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  device: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
  devicePrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  once: { publicKey: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", salt: "DGv6ra1nlYgDCS1FRnbzlw" },
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const bytes = (s: string): Uint8Array<ArrayBuffer> => {
  const b = fromUrl64(s);
  if (b === null) throw new Error("bad test key");
  return b;
};
const KEYS = { publicKey: RFC.once.publicKey, privateKey: RFC.once.privateKey, subject: "https://cognis.example" };

/** What a browser does with a push body: written from RFC 8188 and 8291, apart from the code under test. */
async function open(body: Uint8Array<ArrayBuffer>): Promise<string> {
  const utf8 = (s: string) => Uint8Array.from(new TextEncoder().encode(s));
  const pub = bytes(RFC.device.p256dh);
  const mine = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: toUrl64(pub.slice(1, 33)), y: toUrl64(pub.slice(33)), d: RFC.devicePrivate }, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const salt = body.slice(0, 16);
  const length = body[20] ?? 0;
  const theirs = body.slice(21, 21 + length);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []) }, mine, 256);
  const derive = async (s: Uint8Array<ArrayBuffer>, ikm: ArrayBuffer, info: Uint8Array<ArrayBuffer>, n: number) => crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8);
  const secret = await derive(bytes(RFC.device.auth), shared, Uint8Array.of(...utf8("WebPush: info\0"), ...pub, ...theirs), 32);
  const key = await crypto.subtle.importKey("raw", await derive(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await derive(salt, secret, utf8("Content-Encoding: nonce\0"), 12) }, key, body.slice(21 + length)));
  expect(plain.at(-1)).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe("sealing a push", () => {
  it("gives the bytes RFC 8291 gives for its example", async () => {
    expect(toUrl64(await sealPush(RFC.text, RFC.device, { ...RFC.once, salt: bytes(RFC.once.salt) }))).toBe(RFC.body);
  });
  // Invariant (MN-PH-2): only the device can read it, it reads what was sent, and no two are alike.
  it("is read back by the device it was sealed for, whatever the text", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: "grapheme", maxLength: 600 }), async (text) => {
        const [a, b] = await Promise.all([sealPush(text, RFC.device), sealPush(text, RFC.device)]);
        expect(await open(a)).toBe(text);
        expect(toUrl64(a)).not.toBe(toUrl64(b));
      }),
      { numRuns: 40 },
    );
    await expect(sealPush("x".repeat(4_000), RFC.device)).rejects.toThrow("too long");
    await expect(sealPush("x", { p256dh: "AAAA", auth: RFC.device.auth })).rejects.toThrow("not valid");
  });
  it("signs for the push service it is sent to, for twelve hours", async () => {
    const h = await vapidHeader("https://fcm.googleapis.com/fcm/send/abc", KEYS, 1_700_000_000_000);
    const [, head = "", body = "", sig = "", k = ""] = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h) ?? [];
    expect(k).toBe(KEYS.publicKey);
    const text = (s: string): unknown => JSON.parse(new TextDecoder().decode(bytes(s)));
    expect(text(head)).toEqual({ typ: "JWT", alg: "ES256" });
    expect(text(body)).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_700_043_200, sub: "https://cognis.example" });
    const pub = await crypto.subtle.importKey("raw", bytes(KEYS.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, bytes(sig), Uint8Array.from(new TextEncoder().encode(`${head}.${body}`)))).toBe(true);
  });
});

describe("where a push may go", () => {
  it("is a known push service over https and nowhere else (MN-PH-1)", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://web.push.apple.com/x", "https://push.apple.com/x", "https://push.services.mozilla.com/x", "https://a.b-2.notify.windows.com/x", `https://fcm.googleapis.com/${"x".repeat(973)}`]) expect(isPushEndpoint(ok), ok).toBe(true);
    for (const no of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/fcm.googleapis.com", "https://fcm.googleapis.com:8443/x", "https://user:pass@fcm.googleapis.com/x", "https://notify.windows.com.evil.example", "https://evilpush.apple.com/x", "https://127.0.0.1/x", "https://notify.windows.com/x", "https://xfcm.googleapis.com/x", "https://fcmxgoogleapis.com/x", "https://pushxservices.mozilla.com/x", "https://push.servicesxmozilla.com/x", "https://a.notifyxwindows.com/x", "https://a.notify.windowsxcom/x", "https://pushxapple.com/x", "https://push.applexcom/x", "https://push.apple.com.evil.example/x", "https://push.services.mozilla.com.evil.example/x", "https://evil.example/.push.apple.com", "https://user@fcm.googleapis.com/x", "https://:pass@fcm.googleapis.com/x", "nonsense", `https://fcm.googleapis.com/${"x".repeat(1_000)}`]) expect(isPushEndpoint(no), no).toBe(false);
    fc.assert(fc.property(fc.webUrl(), (u) => !isPushEndpoint(u) || /(googleapis|mozilla|windows|apple)\.com$/.test(new URL(u).hostname)));
  });
  it("takes a browser's keys and nothing else", () => {
    expect(isDeviceKey(RFC.device.p256dh, RFC.device.auth)).toBe(true);
    expect(isDeviceKey(RFC.device.auth, RFC.device.auth)).toBe(false);
    expect(isDeviceKey(RFC.device.p256dh, RFC.device.p256dh)).toBe(false);
    expect(isDeviceKey(`A${RFC.device.p256dh.slice(1)}`, RFC.device.auth)).toBe(false);
    expect(fromUrl64("not base64!")).toBeNull();
  });
});

describe("sending to a person's devices", () => {
  const at = (n: number) => ({ id: `d${String(n)}`, endpoint: `https://fcm.googleapis.com/fcm/send/${String(n)}`, ...RFC.device });
  const message = { id: "ntf_a", severity: "urgent", title: "SOL broke out", body: "b", label: null, links: {}, created_at: 5, count: 1 };
  const run = async (devices: ReturnType<typeof at>[], status: (url: string) => number) => {
    const removed: string[] = [];
    const sent: { url: string; init: Parameters<PushFetch>[1] }[] = [];
    const sender = newPushSender({ list: () => Promise.resolve(devices), remove: (_u, id) => Promise.resolve(removed.push(id)) }, KEYS, (url, init) => {
      sent.push({ url, init });
      const s = status(url);
      return s === 0 ? Promise.reject(new Error("offline")) : Promise.resolve({ ok: s < 300, status: s });
    }, () => 0);
    const failed = await sender.send({ target: "usr", secret: null }, message, 20_000).then(() => null, (e: unknown) => (e instanceof Error ? e.message : ""));
    return { removed, sent, failed };
  };
  it("reaches each one sealed and signed, and forgets those that are gone", async () => {
    const r = await run([at(1), at(2), at(3)], (u) => (u.endsWith("2") ? 410 : u.endsWith("3") ? 404 : 201));
    expect(r.failed).toBeNull();
    expect(r.removed.sort()).toEqual(["d2", "d3"]);
    const first = r.sent[0]?.init;
    expect(first?.headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "86400", urgency: "high" });
    expect(first?.headers["authorization"]).toMatch(/^vapid t=/);
    expect(z.unknown().parse(JSON.parse(await open(first?.body ?? new Uint8Array())))).toEqual({ id: "ntf_a", title: "SOL broke out", body: "b", severity: "urgent", label: null, at: 5 });
  });
  it("fails, to be tried again, only when no device took it", async () => {
    expect((await run([at(1), at(2)], (u) => (u.endsWith("1") ? 0 : 201))).failed).toBeNull();
    expect((await run([at(1), at(2)], () => 0)).failed).toBe("offline");
    expect((await run([at(1)], () => 500)).failed).toBe("push answered 500");
    expect((await run([], () => 201)).failed).toBe("no device has push on");
    // An address that got into the table some other way is still never asked.
    const r = await run([{ ...at(1), endpoint: "https://evil.example/x" }], () => 201);
    expect([r.sent.length, r.failed]).toEqual([0, "no device has push on"]);
  });
});
