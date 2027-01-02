import type { Random } from "../core/random.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import { base58Decode } from "../model/base58.js";
import type { Clock } from "../platform/clock.js";
import { randomHex } from "../platform/entropy.js";
import { sha256Hex } from "../platform/hash.js";
import { verifyEd25519 } from "../platform/solana.js";
import type { AccountRepository } from "../repository/accounts.js";

// API keys (SPEC.md Agent API). MN-API-1: no key, a malformed key, an unknown key or a
// revoked key never yields a caller. MN-API-3: only the SHA-256 of a key is stored; the key
// itself is returned once, at creation, and never logged.

export const KEY_PREFIX = "cg_";
const KEY_PATTERN = /^cg_[0-9a-f]{48}$/;

export interface Caller {
  userId: string;
  keyId: string;
}

export interface IssuedKey {
  userId: string;
  keyId: string;
  /** Shown to the user once. */
  key: string;
}

export interface AuthService {
  authenticate(authorization: string | null): Promise<Result<Caller>>;
  /** A new user with a first key (sign-up; SIWS adds the wallet). */
  createUser(walletPubkey: string | null, label: string, lasts?: number, firstSource?: string | null): Promise<IssuedKey>;
  /** `lasts` in milliseconds for a sign-in; without it the key works until it is turned off. */
  addKey(userId: string, label: string, lasts?: number): Promise<IssuedKey>;
  revokeKey(userId: string, keyId: string): Promise<Result<true>>;
  /** Sign-In With Solana, step 1: the exact text the wallet must sign. */
  challenge(address: string, domain: string): Promise<Result<{ nonce: string; message: string; expires_at: number }>>;
  /** Step 2: a signature over that text signs the wallet in and returns a new API key. */
  signIn(nonce: string, signature: string, firstSource?: string | null): Promise<Result<IssuedKey>>;
  /** Local development only (DEV_SIGNUP=1): a key without a wallet. */
  devKey(): Promise<Result<IssuedKey>>;
}

export const CHALLENGE_TTL_MS = 5 * 60_000;
/** How long a person stays signed in (owner, 2026-12-31). */
export const SIGNED_IN_MS = 5 * 24 * 60 * 60_000;

/** MN-SOL-3: the user signs this text, never a transaction, and it says so. */
export const siwsMessage = (domain: string, address: string, nonce: string, issuedAt: string): string =>
  [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    "",
    "Sign in to Cognis. This signs a message only. It is not a transaction and moves no funds.",
    "",
    `URI: https://${domain}`,
    "Version: 1",
    "Chain ID: devnet",
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join("\n");

const DOMAIN = /^[a-z0-9.-]+(:[0-9]{1,5})?$/;

const unauthorized = <T>(): Result<T> =>
  fail(appError("unauthorized", "missing, invalid or revoked API key", { fix: "send the header `Authorization: Bearer cg_...` with an active key" }));

class Auth implements AuthService {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly clock: Clock,
    private readonly random: () => Random,
    private readonly secret: () => string,
    private readonly devSignup: boolean,
  ) {}

  async challenge(address: string, domain: string): Promise<Result<{ nonce: string; message: string; expires_at: number }>> {
    if (base58Decode(address)?.length !== 32) return fail(appError("invalid_input", "address is not a Solana public key", { path: "address" }));
    if (!DOMAIN.test(domain)) return fail(appError("invalid_input", "bad domain", { path: "domain" }));
    const now = this.clock.now();
    const nonce = randomHex(16);
    const message = siwsMessage(domain, address, nonce, new Date(now).toISOString());
    const expiresAt = now + CHALLENGE_TTL_MS;
    await this.accounts.addChallenge({ nonce, address, message, expiresAt, usedAt: null });
    return ok({ nonce, message, expires_at: expiresAt });
  }

  async signIn(nonce: string, signature: string, firstSource: string | null = null): Promise<Result<IssuedKey>> {
    const refused = fail<IssuedKey>(appError("unauthorized", "sign-in refused", { fix: "request a new challenge and sign its message" }));
    const c = await this.accounts.getChallenge(nonce);
    const sig = base58Decode(signature);
    const pub = c === null ? null : base58Decode(c.address);
    if (c === null || sig === null || pub === null) return refused;
    const valid = await verifyEd25519(Uint8Array.from(pub), new TextEncoder().encode(c.message), Uint8Array.from(sig));
    if (!valid) return refused;
    // Only the first valid use of a challenge, before it expires, gets a key.
    if (!(await this.accounts.consumeChallenge(nonce, this.clock.now()))) return refused;
    const user = await this.accounts.getUserByWallet(c.address);
    return ok(user === null ? await this.createUser(c.address, "wallet", SIGNED_IN_MS, firstSource) : await this.addKey(user.id, "wallet", SIGNED_IN_MS));
  }

  async devKey(): Promise<Result<IssuedKey>> {
    if (!this.devSignup) return fail(appError("not_found", "dev sign-up is off"));
    return ok(await this.createUser(null, "dev"));
  }

  async authenticate(authorization: string | null): Promise<Result<Caller>> {
    const m = /^Bearer (\S+)$/.exec(authorization ?? "");
    const key = m?.[1];
    if (key === undefined || !KEY_PATTERN.test(key)) return unauthorized();
    const row = await this.accounts.findActiveKey(await sha256Hex(key), this.clock.now());
    return row === null ? unauthorized() : ok({ userId: row.userId, keyId: row.id });
  }

  private async newKey(userId: string, label: string, lasts: number | undefined) {
    const now = this.clock.now();
    const key = `${KEY_PREFIX}${this.secret()}`;
    const row = { id: newId("key", this.random()), userId, keyHash: await sha256Hex(key), label, createdAt: now, revokedAt: null, expiresAt: lasts === undefined ? null : now + lasts };
    return { row, issued: { userId, keyId: row.id, key } };
  }

  async createUser(walletPubkey: string | null, label: string, lasts?: number, firstSource: string | null = null): Promise<IssuedKey> {
    const user = { id: newId("usr", this.random()), walletPubkey, createdAt: this.clock.now(), firstSource };
    const { row, issued } = await this.newKey(user.id, label, lasts);
    await this.accounts.createUserWithKey(user, row);
    return issued;
  }

  async addKey(userId: string, label: string, lasts?: number): Promise<IssuedKey> {
    const { row, issued } = await this.newKey(userId, label, lasts);
    await this.accounts.addKey(row);
    return issued;
  }

  async revokeKey(userId: string, keyId: string): Promise<Result<true>> {
    return (await this.accounts.revokeKey(userId, keyId, this.clock.now())) ? ok(true) : fail(appError("not_found", "no active key with that id"));
  }
}

export const newAuthService = (accounts: AccountRepository, clock: Clock, random: () => Random, secret: () => string, devSignup = false): AuthService =>
  new Auth(accounts, clock, random, secret, devSignup);
