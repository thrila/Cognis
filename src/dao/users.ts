import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow } from "./rows.js";

export interface UserRow {
  id: string;
  walletPubkey: string | null;
  createdAt: number;
  /** Where the account first came from (SPEC.md "Growth numbers"). Written once, when it is made. */
  firstSource?: string | null;
}

const Row = z
  .object({ id: z.string(), wallet_pubkey: z.string().nullable(), created_at: z.number().int() })
  .transform((r): UserRow => ({ id: r.id, walletPubkey: r.wallet_pubkey, createdAt: r.created_at }));

export interface UserDao {
  insert(row: UserRow): SqlStatement;
  get(id: string): Promise<UserRow | null>;
  getByWallet(walletPubkey: string): Promise<UserRow | null>;
}

class Users implements UserDao {
  constructor(private readonly db: SqlDb) {}

  insert(row: UserRow): SqlStatement {
    return this.db.prepare("INSERT INTO users (id, wallet_pubkey, created_at, first_source) VALUES (?, ?, ?, ?)").bind(row.id, row.walletPubkey, row.createdAt, row.firstSource ?? null);
  }

  async get(id: string): Promise<UserRow | null> {
    return parseOptionalRow("users", Row, await this.db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first());
  }

  async getByWallet(walletPubkey: string): Promise<UserRow | null> {
    return parseOptionalRow("users", Row, await this.db.prepare("SELECT * FROM users WHERE wallet_pubkey = ?").bind(walletPubkey).first());
  }
}

export const newUserDao = (db: SqlDb): UserDao => new Users(db);
