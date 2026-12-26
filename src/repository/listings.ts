import { z } from "zod";
import type { SqlDb } from "../dao/db.js";
import { parseOptionalRow, parseRows } from "../dao/rows.js";

// The leaderboard's rows (SPEC.md "Leaderboard"). Each write is one conditional statement, so
// two requests at once cannot both win.

const Board = z.object({
  id: z.string(),
  user_id: z.string(),
  playbook_id: z.string(),
  version: z.number().int(),
  title: z.string(),
  author: z.string(),
  about: z.string(),
  price: z.string().nullable(),
  pay_to: z.string().nullable(),
  created_at: z.number().int(),
  symbol: z.string(),
  spec_json: z.string(),
  program: z.string(),
  result_json: z.string(),
  plays: z.number().int(),
  paper_trades: z.number().int(),
  /** micro-USD, summed by SQLite as an integer: null when nothing closed. */
  paper_net: z.number().int().nullable(),
});
export type BoardRow = z.output<typeof Board>;

const Access = z.object({
  listing_id: z.string(),
  user_id: z.string(),
  status: z.enum(["asked", "paying", "granted", "refused"]),
  note: z.string(),
  reference: z.string().nullable(),
  price: z.string().nullable(),
  pay_to: z.string().nullable(),
  signature: z.string().nullable(),
  created_at: z.number().int(),
});
export type AccessRow = z.output<typeof Access>;

export interface NewListing {
  id: string;
  userId: string;
  playbookId: string;
  version: number;
  title: string;
  author: string;
  about: string;
  price: string | null;
  payTo: string | null;
  createdAt: number;
}

// Every paper run of the listed version since its proof counts, good or bad.
const PAPER = `FROM execution_orders o JOIN deployments d ON d.id = o.deployment_id
  WHERE d.user_id = l.user_id AND d.mode = 'paper' AND d.playbook_id = l.playbook_id AND d.playbook_version = l.version AND d.created_at >= p.created_at AND o.kind = 'close' AND o.status = 'filled'`;
const BOARD = `SELECT l.id, l.user_id, l.playbook_id, l.version, l.title, l.author, l.about, l.price, l.pay_to, l.created_at, b.symbol, b.spec_json, p.program, p.result_json,
    (SELECT COUNT(*) FROM playbook_proofs x WHERE x.playbook_id = l.playbook_id AND x.opened = 1) AS plays,
    (SELECT COUNT(*) ${PAPER}) AS paper_trades,
    (SELECT SUM(CAST(o.pnl AS INTEGER)) ${PAPER}) AS paper_net
  FROM listings l JOIN playbooks b ON b.id = l.playbook_id AND b.version = l.version JOIN playbook_proofs p ON p.id = l.proof_id`;

export class ListingRepository {
  constructor(private readonly db: SqlDb) {}

  /** "unproven": no passed validation of that version. "listed": the playbook is up already. */
  async add(l: NewListing): Promise<"added" | "unproven" | "listed"> {
    const r = await this.db
      .prepare(
        `INSERT INTO listings (id, user_id, playbook_id, version, proof_id, title, author, about, price, pay_to, created_at)
         SELECT ?, ?, ?, ?, p.id, ?, ?, ?, ?, ?, ? FROM playbook_proofs p
         WHERE p.user_id = ? AND p.playbook_id = ? AND p.version = ? AND p.passed = 1
           AND NOT EXISTS (SELECT 1 FROM listings WHERE playbook_id = ? AND removed_at IS NULL)
         ORDER BY p.created_at DESC, p.rowid DESC LIMIT 1`,
      )
      .bind(l.id, l.userId, l.playbookId, l.version, l.title, l.author, l.about, l.price, l.payTo, l.createdAt, l.userId, l.playbookId, l.version, l.playbookId)
      .run();
    if (r.meta.changes === 1) return "added";
    return (await this.db.prepare("SELECT 1 AS x FROM listings WHERE playbook_id = ? AND removed_at IS NULL").bind(l.playbookId).first()) === null ? "unproven" : "listed";
  }

  async withdraw(userId: string, id: string, at: number): Promise<boolean> {
    return (await this.db.prepare("UPDATE listings SET removed_at = ? WHERE id = ? AND user_id = ? AND removed_at IS NULL").bind(at, id, userId).run()).meta.changes === 1;
  }

  async board(limit: number): Promise<BoardRow[]> {
    return parseRows("listings", Board, (await this.db.prepare(`${BOARD} WHERE l.removed_at IS NULL ORDER BY l.created_at DESC LIMIT ?`).bind(limit).all()).results);
  }

  /** A listing, even a withdrawn one: people who have access keep it. */
  async get(id: string): Promise<BoardRow | null> {
    return parseOptionalRow("listings", Board, await this.db.prepare(`${BOARD} WHERE l.id = ?`).bind(id).first());
  }
  async open(id: string): Promise<boolean> {
    return (await this.db.prepare("SELECT 1 AS x FROM listings WHERE id = ? AND removed_at IS NULL").bind(id).first()) !== null;
  }
  async proofId(id: string): Promise<string | null> {
    return parseOptionalRow("listings", z.object({ proof_id: z.string() }), await this.db.prepare("SELECT proof_id FROM listings WHERE id = ?").bind(id).first())?.proof_id ?? null;
  }

  async access(listingId: string, userId: string): Promise<AccessRow | null> {
    return parseOptionalRow("listing_access", Access, await this.db.prepare("SELECT * FROM listing_access WHERE listing_id = ? AND user_id = ?").bind(listingId, userId).first());
  }
  async accessOf(userId: string): Promise<AccessRow[]> {
    return parseRows("listing_access", Access, (await this.db.prepare("SELECT * FROM listing_access WHERE user_id = ? ORDER BY created_at DESC LIMIT 200").bind(userId).all()).results);
  }
  /** People waiting on this author. */
  async waiting(authorId: string): Promise<(AccessRow & { title: string })[]> {
    return parseRows("listing_access", Access.extend({ title: z.string() }), (await this.db.prepare("SELECT a.*, l.title FROM listing_access a JOIN listings l ON l.id = a.listing_id WHERE l.user_id = ? AND a.status = 'asked' ORDER BY a.created_at LIMIT 100").bind(authorId).all()).results);
  }

  async ask(listingId: string, userId: string, note: string, at: number): Promise<void> {
    await this.db.prepare("INSERT OR IGNORE INTO listing_access (listing_id, user_id, status, note, created_at) VALUES (?, ?, 'asked', ?, ?)").bind(listingId, userId, note, at).run();
  }
  async answer(authorId: string, listingId: string, userId: string, status: "granted" | "refused", at: number): Promise<boolean> {
    const r = await this.db.prepare("UPDATE listing_access SET status = ?, settled_at = ? WHERE listing_id = ? AND user_id = ? AND status = 'asked' AND EXISTS (SELECT 1 FROM listings WHERE id = ? AND user_id = ?)").bind(status, at, listingId, userId, listingId, authorId).run();
    return r.meta.changes === 1;
  }

  /** Opens a purchase once. A second call changes nothing, so a payment made to the first link still counts. */
  async startPaying(a: { listingId: string; userId: string; reference: string; price: string; payTo: string; at: number }): Promise<void> {
    await this.db.prepare("INSERT OR IGNORE INTO listing_access (listing_id, user_id, status, reference, price, pay_to, created_at) VALUES (?, ?, 'paying', ?, ?, ?, ?)").bind(a.listingId, a.userId, a.reference, a.price, a.payTo, a.at).run();
  }
  /** MN-LB-3: a signature opens one access, whoever asks first. */
  async settle(listingId: string, userId: string, signature: string, at: number): Promise<boolean> {
    const r = await this.db.prepare("UPDATE OR IGNORE listing_access SET status = 'granted', signature = ?, settled_at = ? WHERE listing_id = ? AND user_id = ? AND status = 'paying'").bind(signature, at, listingId, userId).run();
    return r.meta.changes === 1;
  }
}
