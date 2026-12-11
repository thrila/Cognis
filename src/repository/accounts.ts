import { newApiKeyDao, type ApiKeyDao, type ApiKeyRow } from "../dao/api-keys.js";
import type { SqlDb } from "../dao/db.js";
import { newSiwsDao, type ChallengeRow, type SiwsDao } from "../dao/siws.js";
import { newUserDao, type UserDao, type UserRow } from "../dao/users.js";

export type { ChallengeRow } from "../dao/siws.js";

// Users and their API keys. Creating a user with a first key is one unit of work: both rows
// or neither, in one D1 batch.

export interface AccountRepository {
  getUser: UserDao["get"];
  getUserByWallet: UserDao["getByWallet"];
  findActiveKey: ApiKeyDao["findActiveByHash"];
  listKeys: ApiKeyDao["listByUser"];
  createUserWithKey(user: UserRow, key: ApiKeyRow): Promise<void>;
  addKey(key: ApiKeyRow): Promise<void>;
  revokeKey(userId: string, keyId: string, at: number): Promise<boolean>;
  addChallenge(row: ChallengeRow): Promise<void>;
  getChallenge: SiwsDao["get"];
  /** True only for the first caller, and only before expiry. */
  consumeChallenge(nonce: string, now: number): Promise<boolean>;
}

class Accounts implements AccountRepository {
  private readonly users: UserDao;
  private readonly keys: ApiKeyDao;
  private readonly siws: SiwsDao;

  constructor(private readonly db: SqlDb) {
    this.users = newUserDao(db);
    this.keys = newApiKeyDao(db);
    this.siws = newSiwsDao(db);
  }

  getChallenge = (nonce: string): Promise<ChallengeRow | null> => this.siws.get(nonce);

  async addChallenge(row: ChallengeRow): Promise<void> {
    await this.siws.insert(row).run();
  }

  async consumeChallenge(nonce: string, now: number): Promise<boolean> {
    return (await this.siws.consume(nonce, now).run()).meta.changes === 1;
  }

  getUser = (id: string): Promise<UserRow | null> => this.users.get(id);
  getUserByWallet = (wallet: string): Promise<UserRow | null> => this.users.getByWallet(wallet);
  findActiveKey = (hash: string): Promise<ApiKeyRow | null> => this.keys.findActiveByHash(hash);
  listKeys = (userId: string): Promise<ApiKeyRow[]> => this.keys.listByUser(userId);

  async createUserWithKey(user: UserRow, key: ApiKeyRow): Promise<void> {
    await this.db.batch([this.users.insert(user), this.keys.insert(key)]);
  }

  async addKey(key: ApiKeyRow): Promise<void> {
    await this.keys.insert(key).run();
  }

  async revokeKey(userId: string, keyId: string, at: number): Promise<boolean> {
    return (await this.keys.revoke(userId, keyId, at).run()).meta.changes === 1;
  }
}

export const newAccountRepository = (db: SqlDb): AccountRepository => new Accounts(db);
