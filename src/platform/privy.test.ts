import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { newPrivyTokens } from "./privy.js";

const APP = "cmtestappidcmtestappid01";
const NOW = 1_800_000_000_000;
const SUB = "did:privy:cm0123456789abcdef";
const url64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const part = (v: unknown): string => url64(new TextEncoder().encode(JSON.stringify(v)));
const Jwk = z.object({ x: z.string(), y: z.string() });

let ours: CryptoKeyPair;
let theirs: CryptoKeyPair;
let published: { kid: string; kty: string; crv: string; x: string; y: string };
const pair = async (): Promise<CryptoKeyPair> => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
beforeAll(async () => {
  [ours, theirs] = [await pair(), await pair()];
  published = { kid: "k1", kty: "EC", crv: "P-256", ...Jwk.parse(await crypto.subtle.exportKey("jwk", ours.publicKey)) };
});

const claims = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ iss: "privy.io", aud: APP, sub: SUB, sid: "s", iat: NOW / 1000 - 10, exp: NOW / 1000 + 3600, ...over });
const token = async (body: unknown = claims(), head: unknown = { alg: "ES256", kid: "k1", typ: "JWT" }, by = ours): Promise<string> => {
  const text = `${part(head)}.${part(body)}`;
  return `${text}.${url64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, by.privateKey, new TextEncoder().encode(text))))}`;
};
const server = (answer: () => Response = () => Response.json({ keys: [published] })) => {
  const asked: string[] = [];
  return { asked, tokens: newPrivyTokens(APP, (url) => (asked.push(url), Promise.resolve(answer()))) };
};

describe("Privy's tokens", () => {
  it("MN-PV-1: says who a good token is for", async () => {
    const { tokens, asked } = server();
    expect(await tokens.subject(await token(), NOW)).toBe(SUB);
    expect(await tokens.subject(await token(claims({ aud: ["other", APP] })), NOW)).toBe(SUB);
    expect(asked).toEqual([`https://auth.privy.io/api/v1/apps/${APP}/jwks.json`]);
  });
  it("MN-PV-1, MN-PV-2: refuses another issuer, app, key, algorithm or time", async () => {
    const { tokens } = server();
    const bad = [
      token(claims({ iss: "evil.io" })),
      token(claims({ aud: "cmanotherappidanotherapp" })),
      token(claims({ sub: "admin" })),
      token(claims({ exp: NOW / 1000 - 31 })),
      token(claims({ iat: NOW / 1000 + 31 })),
      token(claims({ exp: undefined })),
      token(claims(), { alg: "none", kid: "k1" }),
      token(claims(), { alg: "HS256", kid: "k1" }),
      token(claims(), { alg: "ES256", kid: "k2" }),
      token(claims(), { alg: "ES256" }),
      token(claims(), undefined, theirs),
    ];
    for (const [i, t] of bad.entries()) expect([i, await tokens.subject(await t, NOW)]).toEqual([i, null]);
    // The clocks' leeway, on its good side.
    expect(await tokens.subject(await token(claims({ exp: NOW / 1000 - 29 })), NOW)).toBe(SUB);
    expect(await tokens.subject(await token(claims({ iat: NOW / 1000 + 29 })), NOW)).toBe(SUB);
  });
  // Invariant: change any one character of a good token and it is refused, or it still says the same person.
  it("refuses a token that was touched, and any text at all, without throwing", async () => {
    const { tokens } = server();
    const good = await token();
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: good.length - 1 }), fc.constantFrom("a", "Z", "0", "9", "-", "_", ".", "!"), async (at, c) => {
        // The last character carries unused bits, so a change there may mean the same signature.
        const said = await tokens.subject(good.slice(0, at) + c + good.slice(at + 1), NOW);
        return said === null || good[at] === c || at === good.length - 1;
      }),
      { numRuns: 300 },
    );
    await fc.assert(fc.asyncProperty(fc.string({ unit: "binary", maxLength: 400 }), async (s) => (await tokens.subject(s, NOW)) === null));
    expect(await tokens.subject(`${good}.x`, NOW)).toBeNull();
  });
  it("asks for the keys once, again for an unknown key a minute later, and again after six hours", async () => {
    const { tokens, asked } = server();
    const unknown = await token(claims(), { alg: "ES256", kid: "k9" });
    await tokens.subject(await token(), NOW);
    for (let i = 0; i < 5; i += 1) await tokens.subject(unknown, NOW + i);
    expect(asked.length).toBe(1);
    await tokens.subject(unknown, NOW + 60_000);
    expect(asked.length).toBe(2);
    const later = NOW + 60_000 + 6 * 3_600_000;
    await tokens.subject(await token(claims({ iat: later / 1000, exp: later / 1000 + 60 })), later);
    expect(asked.length).toBe(3);
  });
  it("says so when the keys cannot be read, instead of refusing the person", async () => {
    const { tokens } = server(() => new Response("no", { status: 503 }));
    await expect(tokens.subject(await token(), NOW)).rejects.toThrow("HTTP 503");
  });
});
