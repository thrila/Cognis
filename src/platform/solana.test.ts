import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { base58Decode, base58Encode } from "../model/base58.js";
import { compactU16, MEMO_PROGRAM_ID, memoMessage, newDevnetAnchor, signerFromKeypairJson, type FetchLike } from "./solana.js";

const newKeypairJson = async (): Promise<string> => {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  if (!("privateKey" in pair)) throw new Error("expected a key pair");
  const jwk = z.object({ d: z.string(), x: z.string() }).parse(await crypto.subtle.exportKey("jwk", pair.privateKey));
  const raw = (s: string) => [...Buffer.from(s, "base64url")];
  return JSON.stringify([...raw(jwk.d), ...raw(jwk.x)]);
};

const readCompact = (b: Uint8Array, at: number): [number, number] => {
  let v = 0;
  for (let i = 0; ; i += 1) {
    const byte = b[at + i] ?? 0;
    v |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return [v, at + i + 1];
  }
};

describe("compact-u16", () => {
  it("encodes like Solana's shortvec and decodes back", () => {
    expect(compactU16(0)).toEqual([0]);
    expect(compactU16(0x7f)).toEqual([0x7f]);
    expect(compactU16(0x80)).toEqual([0x80, 0x01]);
    expect(compactU16(0x3fff)).toEqual([0xff, 0x7f]);
    expect(compactU16(0x4000)).toEqual([0x80, 0x80, 0x01]);
    expect(compactU16(0xffff)).toEqual([0xff, 0xff, 0x03]);
    expect(() => compactU16(0x10000)).toThrow(RangeError);
    fc.assert(fc.property(fc.integer({ min: 0, max: 0xffff }), (n) => readCompact(Uint8Array.from(compactU16(n)), 0)[0] === n));
  });
});

describe("devnet memo anchor", () => {
  it("sends one signed memo transaction to devnet and returns its signature", async () => {
    const text = await newKeypairJson();
    const signer = await signerFromKeypairJson(text);
    if (signer === null) throw new Error("signer");
    const blockhash = base58Encode(new Uint8Array(32).fill(7));
    const sentBodies: unknown[] = [];
    let sentTx: Uint8Array<ArrayBuffer> = new Uint8Array();
    const fetchFn: FetchLike = (url, init) => {
      expect(url).toBe("https://api.devnet.solana.com");
      const body = z.object({ method: z.string(), params: z.array(z.unknown()) }).parse(JSON.parse(init.body));
      sentBodies.push(body.method);
      if (body.method === "getLatestBlockhash") return Promise.resolve({ json: () => Promise.resolve({ result: { value: { blockhash } } }) });
      sentTx = Uint8Array.from(Buffer.from(z.string().parse(body.params[0]), "base64"));
      const sig = base58Encode(sentTx.slice(1, 65));
      return Promise.resolve({ json: () => Promise.resolve({ result: sig }) });
    };
    const memo = "cognis:v1 run=run_x report=ab12";
    const sig = await newDevnetAnchor(signer, fetchFn).anchor(memo);
    expect(sentBodies).toEqual(["getLatestBlockhash", "sendTransaction"]);

    // Layout: 1 signature, then the message; the signature verifies over the message.
    expect(sentTx[0]).toBe(1);
    const signature = sentTx.slice(1, 65);
    const message = sentTx.slice(65);
    expect(base58Encode(signature)).toBe(sig);
    expect(Buffer.from(message).equals(Buffer.from(memoMessage(signer.publicKey, base58Decode(blockhash) ?? new Uint8Array(), new TextEncoder().encode(memo))))).toBe(true);
    const pub = await crypto.subtle.importKey("raw", signer.publicKey, "Ed25519", false, ["verify"]);
    expect(await crypto.subtle.verify("Ed25519", pub, signature, message)).toBe(true);
    // header, accounts (payer, memo program), blockhash, one instruction carrying the memo
    expect([...message.slice(0, 4)]).toEqual([1, 0, 1, 2]);
    expect(base58Encode(message.slice(36, 68))).toBe(MEMO_PROGRAM_ID);
    expect(new TextDecoder().decode(message.slice(message.length - memo.length))).toBe(memo);
  });

  // MN-SOL-2 and MN-SOL-4.
  it("refuses other clusters and bad keypairs without echoing them", async () => {
    const signer = await signerFromKeypairJson(await newKeypairJson());
    if (signer === null) throw new Error("signer");
    const never: FetchLike = () => Promise.reject(new Error("must not be called"));
    for (const url of ["https://api.mainnet-beta.solana.com", "https://api.testnet.solana.com", "https://api.devnet.solana.com.evil.example"]) {
      expect(() => newDevnetAnchor(signer, never, url)).toThrow("only Solana devnet is allowed");
    }
    const secret = JSON.stringify(Array.from({ length: 63 }, (_, i) => i));
    expect(await signerFromKeypairJson(secret)).toBeNull();
    expect(await signerFromKeypairJson("not json")).toBeNull();
    const failing: FetchLike = () => Promise.resolve({ json: () => Promise.resolve({ error: { message: "blockhash not found" } }) });
    await expect(newDevnetAnchor(signer, failing).anchor("m")).rejects.toThrow("devnet getLatestBlockhash: blockhash not found");
    await expect(newDevnetAnchor(signer, never).anchor("m")).rejects.toThrow("must not be called");
  });
});
