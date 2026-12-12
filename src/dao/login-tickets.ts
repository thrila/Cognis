import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseOptionalRow } from "./rows.js";

// Single-use tickets the OAuth callback hands the web app (migrations/0008_oauth.sql).

export interface LoginTicketRow {
  ticketHash: string;
  userId: string;
  provider: string;
  expiresAt: number;
  usedAt: number | null;
}

const Row = z
  .object({ ticket_hash: z.string(), user_id: z.string(), provider: z.string(), expires_at: z.number().int(), used_at: z.number().int().nullable() })
  .transform((r): LoginTicketRow => ({ ticketHash: r.ticket_hash, userId: r.user_id, provider: r.provider, expiresAt: r.expires_at, usedAt: r.used_at }));

export interface LoginTicketDao {
  insert(row: LoginTicketRow): SqlStatement;
  get(ticketHash: string): Promise<LoginTicketRow | null>;
  /** Marks the ticket used if it is unused and unexpired; changes = 1 only for the first caller. */
  consume(ticketHash: string, now: number): SqlStatement;
}

class LoginTickets implements LoginTicketDao {
  constructor(private readonly db: SqlDb) {}

  insert(r: LoginTicketRow): SqlStatement {
    return this.db
      .prepare("INSERT INTO login_tickets (ticket_hash, user_id, provider, expires_at, used_at) VALUES (?, ?, ?, ?, ?)")
      .bind(r.ticketHash, r.userId, r.provider, r.expiresAt, r.usedAt);
  }

  async get(ticketHash: string): Promise<LoginTicketRow | null> {
    return parseOptionalRow("login_tickets", Row, await this.db.prepare("SELECT * FROM login_tickets WHERE ticket_hash = ?").bind(ticketHash).first());
  }

  consume(ticketHash: string, now: number): SqlStatement {
    return this.db.prepare("UPDATE login_tickets SET used_at = ? WHERE ticket_hash = ? AND used_at IS NULL AND expires_at > ?").bind(now, ticketHash, now);
  }
}

export const newLoginTicketDao = (db: SqlDb): LoginTicketDao => new LoginTickets(db);
