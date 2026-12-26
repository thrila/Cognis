import { z } from "zod";
import { parsePlaybook } from "../core/playbook.js";
import { rankScore } from "../core/ranking.js";
import type { Random } from "../core/random.js";
import { base58Decode, base58Encode } from "../model/base58.js";
import { appError, fail, ok, type AppError, type Result } from "../model/errors.js";
import { idSchema, newId, versionedRef } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { payLink, type PaymentReader } from "../platform/solana-pay.js";
import type { ExecutionRepository } from "../repository/execution.js";
import type { AccessRow, BoardRow, ListingRepository } from "../repository/listings.js";
import { usd, type ExecutionService } from "./execution.js";

// The leaderboard and access to what is on it (SPEC.md "Leaderboard"). A view is built field by
// field from a listing, so the rules and the author's id cannot slip into it (MN-LB-1).

const BOARD_ROWS = 100;
const USDC = 1_000_000n;

const Words = (max: number) => z.string().trim().min(1).max(max).refine((s) => !/[\p{Cc}\p{Cf}]/u.test(s), "plain text only");
const Address = z.string().refine((s) => base58Decode(s)?.length === 32, "not a Solana address");
export const ListInput = z
  .strictObject({
    playbook: versionedRef("play"),
    title: Words(60),
    author: Words(30),
    about: z.string().trim().max(280).default(""),
    /** Whole USDC, once. Left out: the author lets people in by hand. */
    price_usdc: z.number().int().min(1).max(10_000).optional(),
    pay_to: Address.optional(),
  })
  .refine((i) => (i.price_usdc === undefined) === (i.pay_to === undefined), { path: ["pay_to"], message: "a price needs the Solana address that gets paid, and the other way round" });
export const AskInput = z.strictObject({ note: z.string().trim().max(200).default("") });
export const AnswerInput = z.strictObject({ user: idSchema("usr"), allow: z.boolean() });

const Result_ = z.object({
  test: z.object({ trades: z.number(), wins: z.number(), expectancy_r: z.number(), sharpe_per_trade: z.number() }),
  sealed: z.object({ trades: z.number(), expectancy_r: z.number(), return_bps: z.number() }),
  rounds: z.array(z.object({ curve: z.array(z.object({ at: z.number(), bps: z.number() })) })),
});

export interface ListingDeps {
  listings: ListingRepository;
  execution: Pick<ExecutionRepository, "playbooks">;
  runner: Pick<ExecutionService, "startListed">;
  /** Null: no Solana endpoint is set up, so nothing can be sold here. */
  payments: PaymentReader | null;
  clock: Clock;
  random: () => Random;
  /** 32 random bytes. */
  bytes: () => Uint8Array;
}

const notFound = (): AppError => appError("not_found", "no such listing", { fix: "get_leaderboard shows what is listed" });

/** What it trades and on which bars, from the saved rules or strategy file. */
function barsOf(specJson: string): { timeframe: string; universe: readonly string[] } {
  const r = parsePlaybook(JSON.parse(specJson));
  if (!r.ok) throw new Error("a listed playbook no longer reads");
  return { timeframe: r.playbook.timeframe, universe: r.playbook.universe };
}

function boardView(r: BoardRow) {
  const p = Result_.parse(JSON.parse(r.result_json));
  return {
    id: r.id,
    title: r.title,
    author: r.author,
    about: r.about,
    symbol: r.symbol,
    ...barsOf(r.spec_json),
    program: r.program,
    listed_at: r.created_at,
    price_usdc: r.price === null ? null : (BigInt(r.price) / USDC).toString(),
    score: Number(rankScore({ trades: p.test.trades, sharpe: p.test.sharpe_per_trade }, r.plays).toFixed(2)),
    test: p.test,
    sealed: { trades: p.sealed.trades, expectancy_r: p.sealed.expectancy_r, return_bps: p.sealed.return_bps },
    times_sealed_piece_played: r.plays,
    paper: { closed_trades: r.paper_trades, net_pnl: usd(BigInt(r.paper_net ?? 0)) },
    // The test rounds' equity end to end, bps of the start.
    curve: p.rounds.reduce<{ at: number; bps: number }[]>((all, round) => {
      const base = all.at(-1)?.bps ?? 0;
      return [...all, ...round.curve.map((c) => ({ at: c.at, bps: base + c.bps }))];
    }, []),
  };
}

export class ListingService {
  constructor(private readonly d: ListingDeps) {}

  async board() {
    const rows = (await this.d.listings.board(BOARD_ROWS)).map(boardView).sort((a, b) => b.score - a.score || a.listed_at - b.listed_at);
    return { label: "Simulated", ranked_by: "Per-trade Sharpe times the root of the trade count in walk-forward tests, less a penalty for each extra try.", entries: rows.map((r, i) => ({ rank: i + 1, ...r })) };
  }

  /** What this person has listed, may run, and is asked for. */
  async mine(userId: string) {
    const [access, waiting, board] = await Promise.all([this.d.listings.accessOf(userId), this.d.listings.waiting(userId), this.d.listings.board(BOARD_ROWS)]);
    return {
      can_sell: this.d.payments !== null,
      listed: board.filter((r) => r.user_id === userId).map((r) => ({ id: r.id, title: r.title, playbook: `${r.playbook_id}@${String(r.version)}` })),
      access: access.map((a) => ({ listing: a.listing_id, status: a.status })),
      requests: waiting.map((a) => ({ listing: a.listing_id, title: a.title, user: a.user_id, note: a.note, at: a.created_at })),
    };
  }

  async list(userId: string, i: z.output<typeof ListInput>): Promise<Result<unknown>> {
    if (i.price_usdc !== undefined && this.d.payments === null) return fail(appError("conflict", "paid access is not set up on this server", { path: "price_usdc", fix: "leave the price out and let people in by hand" }));
    const row = await this.d.execution.playbooks.get(userId, i.playbook.id, i.playbook.version);
    if (row === null) return fail(appError("not_found", "no such playbook", { fix: "list_playbooks shows yours" }));
    const id = newId("list", this.d.random());
    const added = await this.d.listings.add({ id, userId, playbookId: row.id, version: row.version, title: i.title, author: i.author, about: i.about, price: i.price_usdc === undefined ? null : (BigInt(i.price_usdc) * USDC).toString(), payTo: i.pay_to ?? null, createdAt: this.d.clock.now() });
    if (added === "unproven") return fail(appError("conflict", "only a version that passed validation can be listed", { path: "playbook", fix: "run_validation" }));
    if (added === "listed") return fail(appError("conflict", "this playbook is already listed", { path: "playbook", fix: "withdraw it first to list another version" }));
    return ok({ listing: id });
  }

  async withdraw(userId: string, id: string): Promise<Result<unknown>> {
    return (await this.d.listings.withdraw(userId, id, this.d.clock.now())) ? ok({ withdrawn: id }) : fail(notFound());
  }

  /** Asks the author, or opens a purchase, by how the listing is offered. */
  async ask(userId: string, id: string, note: string): Promise<Result<unknown>> {
    const l = (await this.d.listings.open(id)) ? await this.d.listings.get(id) : null;
    if (l === null) return fail(notFound());
    if (l.user_id === userId) return fail(appError("conflict", "this one is yours", { fix: "start it from your playbooks" }));
    const now = this.d.clock.now();
    if (l.price === null || l.pay_to === null) await this.d.listings.ask(id, userId, note, now);
    else {
      if (this.d.payments === null) return fail(appError("conflict", "paid access is not set up on this server"));
      await this.d.listings.startPaying({ listingId: id, userId, reference: base58Encode(this.d.bytes()), price: l.price, payTo: l.pay_to, at: now });
    }
    return this.state(userId, id);
  }

  private view(a: AccessRow, title: string) {
    const pay = a.status === "paying" && a.reference !== null && a.price !== null && a.pay_to !== null ? { usdc: (BigInt(a.price) / USDC).toString(), pay_to: a.pay_to, link: payLink({ payTo: a.pay_to, usdc: (BigInt(a.price) / USDC).toString(), reference: a.reference, label: title }) } : null;
    return { listing: a.listing_id, status: a.status, pay };
  }

  private async state(userId: string, id: string): Promise<Result<unknown>> {
    const [a, l] = await Promise.all([this.d.listings.access(id, userId), this.d.listings.get(id)]);
    return a === null || l === null ? fail(notFound()) : ok(this.view(a, l.title));
  }

  /** Looks for the payment on chain and opens access if it is there (MN-LB-3). */
  async check(userId: string, id: string): Promise<Result<unknown>> {
    const a = await this.d.listings.access(id, userId);
    if (a === null) return fail(notFound());
    if (a.status !== "paying" || a.reference === null || a.price === null || a.pay_to === null || this.d.payments === null) return this.state(userId, id);
    const price = BigInt(a.price);
    try {
      for (const p of await this.d.payments.find(a.reference, a.pay_to)) if (p.received >= price && (await this.d.listings.settle(id, userId, p.signature, this.d.clock.now()))) break;
    } catch (e) {
      console.error("payment check", e instanceof Error ? e.message : "");
      return fail(appError("internal", "Solana could not be reached", { fix: "your payment is safe; check again in a minute" }));
    }
    return this.state(userId, id);
  }

  async answer(authorId: string, id: string, i: z.output<typeof AnswerInput>): Promise<Result<unknown>> {
    return (await this.d.listings.answer(authorId, id, i.user, i.allow ? "granted" : "refused", this.d.clock.now())) ? ok({ listing: id, user: i.user, status: i.allow ? "granted" : "refused" }) : fail(appError("not_found", "no one is waiting on that", { fix: "reload the page" }));
  }

  /** Runs it on paper for its author or someone with access (MN-LB-2). */
  async follow(userId: string, id: string): Promise<Result<unknown>> {
    const l = await this.d.listings.get(id);
    if (l === null) return fail(notFound());
    const row = await this.d.execution.playbooks.runnable(userId, l.playbook_id, l.version, "paper");
    if (row === null) return fail(appError("conflict", "you do not have access to this one yet", { fix: "ask for it on the leaderboard in Cognis" }));
    const proof = await this.d.execution.playbooks.proof(l.user_id, l.playbook_id, l.version, l.program);
    return proof === null ? fail(notFound()) : this.d.runner.startListed(userId, row, proof);
  }
}
