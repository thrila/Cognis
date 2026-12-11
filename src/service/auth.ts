import type { Random } from "../core/random.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { sha256Hex } from "../platform/hash.js";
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
  createUser(walletPubkey: string | null, label: string): Promise<IssuedKey>;
  addKey(userId: string, label: string): Promise<IssuedKey>;
  revokeKey(userId: string, keyId: string): Promise<Result<true>>;
}

const unauthorized = <T>(): Result<T> =>
  fail(appError("unauthorized", "missing, invalid or revoked API key", { fix: "send the header `Authorization: Bearer cg_...` with an active key" }));

class Auth implements AuthService {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly clock: Clock,
    private readonly random: () => Random,
    private readonly secret: () => string,
  ) {}

  async authenticate(authorization: string | null): Promise<Result<Caller>> {
    const m = /^Bearer (\S+)$/.exec(authorization ?? "");
    const key = m?.[1];
    if (key === undefined || !KEY_PATTERN.test(key)) return unauthorized();
    const row = await this.accounts.findActiveKey(await sha256Hex(key));
    return row === null ? unauthorized() : ok({ userId: row.userId, keyId: row.id });
  }

  private async newKey(userId: string, label: string) {
    const key = `${KEY_PREFIX}${this.secret()}`;
    const row = { id: newId("key", this.random()), userId, keyHash: await sha256Hex(key), label, createdAt: this.clock.now(), revokedAt: null };
    return { row, issued: { userId, keyId: row.id, key } };
  }

  async createUser(walletPubkey: string | null, label: string): Promise<IssuedKey> {
    const user = { id: newId("usr", this.random()), walletPubkey, createdAt: this.clock.now() };
    const { row, issued } = await this.newKey(user.id, label);
    await this.accounts.createUserWithKey(user, row);
    return issued;
  }

  async addKey(userId: string, label: string): Promise<IssuedKey> {
    const { row, issued } = await this.newKey(userId, label);
    await this.accounts.addKey(row);
    return issued;
  }

  async revokeKey(userId: string, keyId: string): Promise<Result<true>> {
    return (await this.accounts.revokeKey(userId, keyId, this.clock.now())) ? ok(true) : fail(appError("not_found", "no active key with that id"));
  }
}

export const newAuthService = (accounts: AccountRepository, clock: Clock, random: () => Random, secret: () => string): AuthService =>
  new Auth(accounts, clock, random, secret);
