import { z } from "zod";
import { base58Decode, base58Encode } from "../model/base58.js";

// Devnet memo anchoring (SPEC.md "Solana anchoring and sign-in"), with no Solana SDK: a memo
// transaction is one legacy message with one instruction, signed with Ed25519 through
// WebCrypto. MN-SOL-2: the only cluster this file will talk to is devnet. MN-SOL-4: the
// keypair stays inside a non-extractable CryptoKey and never appears in errors or logs.

export const DEVNET_RPC = "https://api.devnet.solana.com";
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const MAX_MEMO_BYTES = 566;

export const explorerUrl = (signature: string): string => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;

export function compactU16(n: number): number[] {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new RangeError("compact-u16 out of range");
  const out: number[] = [];
  let v = n;
  for (;;) {
    const low = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(low);
      return out;
    }
    out.push(low | 0x80);
  }
}

const key32 = (b58: string): Uint8Array => {
  const b = base58Decode(b58);
  if (b === null || b.length !== 32) throw new Error("not a 32-byte base58 key");
  return b;
};

/** The legacy message for one memo instruction paid and signed by `payer`. */
export function memoMessage(payer: Uint8Array, recentBlockhash: Uint8Array, memo: Uint8Array): Uint8Array<ArrayBuffer> {
  if (payer.length !== 32 || recentBlockhash.length !== 32) throw new Error("payer and blockhash must be 32 bytes");
  if (memo.length > MAX_MEMO_BYTES) throw new Error("memo too long");
  return Uint8Array.from([
    1, // required signatures
    0, // read-only signed accounts
    1, // read-only unsigned accounts (the memo program)
    ...compactU16(2),
    ...payer,
    ...key32(MEMO_PROGRAM_ID),
    ...recentBlockhash,
    ...compactU16(1), // one instruction
    1, // program id index: the memo program
    ...compactU16(0), // no accounts
    ...compactU16(memo.length),
    ...memo,
  ]);
}

export const transactionBytes = (signature: Uint8Array, message: Uint8Array): Uint8Array => Uint8Array.from([...compactU16(1), ...signature, ...message]);

export interface Signer {
  readonly publicKey: Uint8Array<ArrayBuffer>;
  sign(message: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>;
}

const KeypairJson = z.array(z.number().int().min(0).max(255)).length(64);

const b64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** A signer from a Solana CLI keypair file's text (64 numbers), or null. Never echoes the input. */
export async function signerFromKeypairJson(text: string): Promise<Signer | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = KeypairJson.safeParse(raw);
  if (!parsed.success) return null;
  const bytes = Uint8Array.from(parsed.data);
  const publicKey = bytes.slice(32);
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d: b64url(bytes.slice(0, 32)), x: b64url(publicKey) }, { name: "Ed25519" }, false, ["sign"]);
    return { publicKey, sign: async (m) => new Uint8Array(await crypto.subtle.sign("Ed25519", key, m)) };
  } catch {
    return null;
  }
}

export interface ChainAnchor {
  /** Writes the memo to devnet and returns the transaction signature. */
  anchor(memo: string): Promise<string>;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ json(): Promise<unknown> }>;

const RpcResult = <T extends z.ZodType>(result: T) => z.union([z.object({ result }), z.object({ error: z.object({ message: z.string() }) })]);
const Blockhash = RpcResult(z.object({ value: z.object({ blockhash: z.string() }) }));
const Sent = RpcResult(z.string());

export function newDevnetAnchor(signer: Signer, fetchFn: FetchLike, rpcUrl: string = DEVNET_RPC): ChainAnchor {
  // MN-SOL-2: refuse anything but devnet before any request can be made.
  if (new URL(rpcUrl).hostname !== "api.devnet.solana.com") throw new Error("only Solana devnet is allowed");
  let id = 0;
  const rpc = async <T extends z.ZodType>(method: string, params: unknown[], schema: T): Promise<z.output<T>> => {
    id += 1;
    const res = await fetchFn(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    return schema.parse(await res.json());
  };
  return {
    anchor: async (memo) => {
      const bh = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }], Blockhash);
      if ("error" in bh) throw new Error(`devnet getLatestBlockhash: ${bh.error.message}`);
      const blockhash = base58Decode(bh.result.value.blockhash);
      if (blockhash === null || blockhash.length !== 32) throw new Error("devnet returned a bad blockhash");
      const message = memoMessage(signer.publicKey, blockhash, new TextEncoder().encode(memo));
      const signature = await signer.sign(message);
      const tx = transactionBytes(signature, message);
      const sent = await rpc("sendTransaction", [btoa(String.fromCharCode(...tx)), { encoding: "base64", preflightCommitment: "confirmed" }], Sent);
      if ("error" in sent) throw new Error(`devnet sendTransaction: ${sent.error.message}`);
      const expected = base58Encode(signature);
      if (sent.result !== expected) throw new Error("devnet returned a different signature");
      return expected;
    },
  };
}

/** Ed25519 check of `signature` over `message` by the 32-byte public key `publicKey`. */
export async function verifyEd25519(publicKey: Uint8Array<ArrayBuffer>, message: Uint8Array<ArrayBuffer>, signature: Uint8Array<ArrayBuffer>): Promise<boolean> {
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey("raw", publicKey, "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, signature, message);
  } catch {
    return false;
  }
}
