import { newApiKeyDao, type ApiKeyDao, type ApiKeyRow } from "../dao/api-keys.js";
import type { SqlDb } from "../dao/db.js";
import { newIdentityDao, type IdentityDao, type IdentityRow } from "../dao/identities.js";
import { newLoginTicketDao, type LoginTicketDao, type LoginTicketRow } from "../dao/login-tickets.js";
import { newOAuthStateDao, type OAuthStateDao, type OAuthStateRow } from "../dao/oauth-states.js";
import { newSiwsDao, type ChallengeRow, type SiwsDao } from "../dao/siws.js";
import { newUserDao, type UserDao, type UserRow } from "../dao/users.js";

export type { ChallengeRow } from "../dao/siws.js";
export type { IdentityRow, Provider } from "../dao/identities.js";
export type { LoginTicketRow } from "../dao/login-tickets.js";
export type { OAuthStateRow } from "../dao/oauth-states.js";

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
  getIdentity: IdentityDao["get"];
  /** A new user and the provider account that signs it in: both rows or neither. */
  createUserWithIdentity(user: UserRow, identity: IdentityRow): Promise<void>;
  addOAuthState(row: OAuthStateRow): Promise<void>;
  /** The state's row if this call used it (first use, before expiry); null otherwise. */
  takeOAuthState(state: string, now: number): Promise<OAuthStateRow | null>;
  addLoginTicket(row: LoginTicketRow): Promise<void>;
  /** The ticket's row if this call used it (first use, before expiry); null otherwise. */
  takeLoginTicket(ticketHash: string, now: number): Promise<LoginTicketRow | null>;
}

class Accounts implements AccountRepository {
  private readonly users: UserDao;
  private readonly keys: ApiKeyDao;
  private readonly siws: SiwsDao;
  private readonly identities: IdentityDao;
  private readonly states: OAuthStateDao;
  private readonly tickets: LoginTicketDao;

  constructor(private readonly db: SqlDb) {
    this.users = newUserDao(db);
    this.keys = newApiKeyDao(db);
    this.siws = newSiwsDao(db);
    this.identities = newIdentityDao(db);
    this.states = newOAuthStateDao(db);
    this.tickets = newLoginTicketDao(db);
  }

  getIdentity = (provider: IdentityRow["provider"], subject: string): Promise<IdentityRow | null> => this.identities.get(provider, subject);

  async createUserWithIdentity(user: UserRow, identity: IdentityRow): Promise<void> {
    await this.db.batch([this.users.insert(user), this.identities.insert(identity)]);
  }

  async addOAuthState(row: OAuthStateRow): Promise<void> {
    await this.states.insert(row).run();
  }

  async takeOAuthState(state: string, now: number): Promise<OAuthStateRow | null> {
    if ((await this.states.consume(state, now).run()).meta.changes !== 1) return null;
    return this.states.get(state);
  }

  async addLoginTicket(row: LoginTicketRow): Promise<void> {
    await this.tickets.insert(row).run();
  }

  async takeLoginTicket(ticketHash: string, now: number): Promise<LoginTicketRow | null> {
    if ((await this.tickets.consume(ticketHash, now).run()).meta.changes !== 1) return null;
    return this.tickets.get(ticketHash);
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
  findActiveKey = (hash: string, now: number): Promise<ApiKeyRow | null> => this.keys.findActiveByHash(hash, now);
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
