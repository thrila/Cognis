import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import { base58Encode } from "../model/base58.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import { newAccountRepository } from "../repository/accounts.js";
import { CHALLENGE_TTL_MS, newAuthService, type AuthService } from "./auth.js";

// Sign-In With Solana (MN-SOL-3): a signed text challenge gets a key; anything else does not.

interface Wallet {
  address: string;
  sign(message: string): Promise<string>;
}

const newWallet = async (): Promise<Wallet> => {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  if (!("privateKey" in pair)) throw new Error("expected a key pair");
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    address: base58Encode(raw),
    sign: async (message) => base58Encode(new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(message)))),
  };
};

const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let auth: AuthService;
let devAuth: AuthService;

beforeEach(() => {
  db = sqliteDb();
  clock = fixedClock(1_700_000_000_000);
  let n = 1n;
  let s = 0;
  const secret = () => (s++).toString(16).padStart(48, "0");
  auth = newAuthService(newAccountRepository(db), clock, () => seededRandom(n++), secret);
  devAuth = newAuthService(newAccountRepository(db), clock, () => seededRandom(n++), secret, true);
});
afterEach(() => db.close());

describe("sign in with Solana", () => {
  it("a signed challenge gives a working key, and the same wallet comes back as the same user", async () => {
    const w = await newWallet();
    const c = value(await auth.challenge(w.address, "cognis.example"));
    expect(c.message).toContain("It is not a transaction and moves no funds.");
    expect(c.message).toContain(w.address);
    expect(c.message).toContain(`Nonce: ${c.nonce}`);
    expect(c.expires_at).toBe(clock.now() + CHALLENGE_TTL_MS);

    const first = value(await auth.signIn(c.nonce, await w.sign(c.message)));
    expect(value(await auth.authenticate(`Bearer ${first.key}`)).userId).toBe(first.userId);

    const c2 = value(await auth.challenge(w.address, "cognis.example"));
    const second = value(await auth.signIn(c2.nonce, await w.sign(c2.message)));
    expect(second.userId).toBe(first.userId);
    expect(second.keyId).not.toBe(first.keyId);
  });

  // SPEC.md "Growth numbers": where an account first came from is written when it is made, only then.
  it("keeps the first source on the account it makes, and never changes it", async () => {
    const w = await newWallet();
    for (const source of ["a.com", "later.com"]) {
      const c = value(await auth.challenge(w.address, "cognis.example"));
      value(await auth.signIn(c.nonce, await w.sign(c.message), source));
    }
    expect((await db.prepare("SELECT first_source FROM users").all()).results).toEqual([{ first_source: "a.com" }]);
  });

  it("refuses a reused nonce", async () => {
    const w = await newWallet();
    const c = value(await auth.challenge(w.address, "cognis.example"));
    const sig = await w.sign(c.message);
    value(await auth.signIn(c.nonce, sig));
    const again = await auth.signIn(c.nonce, sig);
    expect(again.ok).toBe(false);
    expect(!again.ok && again.error.code).toBe("unauthorized");
  });

  it("refuses an expired challenge", async () => {
    const w = await newWallet();
    const c = value(await auth.challenge(w.address, "cognis.example"));
    const sig = await w.sign(c.message);
    clock.advance(CHALLENGE_TTL_MS);
    expect((await auth.signIn(c.nonce, sig)).ok).toBe(false);
  });

  it("refuses another wallet's signature, a signature over other text, and junk", async () => {
    const w = await newWallet();
    const other = await newWallet();
    const c = value(await auth.challenge(w.address, "cognis.example"));
    expect((await auth.signIn(c.nonce, await other.sign(c.message))).ok).toBe(false);
    expect((await auth.signIn(c.nonce, await w.sign(c.message + " "))).ok).toBe(false);
    expect((await auth.signIn(c.nonce, "not-base58-0OIl")).ok).toBe(false);
    expect((await auth.signIn("0".repeat(32), await w.sign(c.message))).ok).toBe(false);
    // The failures did not burn the challenge: the right signature still works once.
    expect((await auth.signIn(c.nonce, await w.sign(c.message))).ok).toBe(true);
  });

  it("refuses addresses that are not public keys and bad domains", async () => {
    expect((await auth.challenge("abc", "cognis.example")).ok).toBe(false);
    expect((await auth.challenge(base58Encode(new Uint8Array(31).fill(1)), "cognis.example")).ok).toBe(false);
    const w = await newWallet();
    expect((await auth.challenge(w.address, "evil.example/\nURI: https://x")).ok).toBe(false);
  });

  it("hands out dev keys only when dev sign-up is on", async () => {
    const off = await auth.devKey();
    expect(!off.ok && off.error.code).toBe("not_found");
    const key = value(await devAuth.devKey());
    expect(value(await devAuth.authenticate(`Bearer ${key.key}`)).userId).toBe(key.userId);
  });
});
