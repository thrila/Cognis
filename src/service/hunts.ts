import { z } from "zod";
import { ask, ASK_MS, chainFill, declined, decodeHunt, encodeHunt, equityOf, FILTERS, HuntInput, LAMPORTS, lossLine, mayGoLive, newHunt, next, observe, paperBuy, paperSell, refusedBy, roundTripBps, skipped, stuck, TRIAL_MS, TRIAL_TRADES, trialNeeds, type Ask, type Closed, type Filter, type Hunt, type HuntState, type Token } from "../core/hunt.js";
import type { Random } from "../core/random.js";
import { appError, fail, ok, type AppError, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { FeedError, LISTS, NoRoute, signedSwap, SOL_MINT, type ChainReader, type ListName, type TokenFeed } from "../platform/jupiter.js";
import type { HuntRepository, HuntRow, HuntWrite } from "../repository/hunts.js";
import { LIVE_CONFIRMATION } from "./execution.js";
import type { NotifyService } from "./notify.js";

// Token hunts (SPEC.md "Pump.fun"): what a person asks for, and the worker's step. On paper a
// step fills at the swap service's own quote; live it asks the person, whose wallet signs.

const MAX_HUNTS = 3;
const STEP_MS = 20_000;
/** Sooner, and off the beat of the other hunts, when the feed's limit cut a purchase short. */
const RETRY_MS = 7_000;
const LIST_MS = 60_000;
const POINT_MS = 300_000;
/** Trades one step may make before it lets the others have a turn. */
const ROUNDS = 4;
const SLIPPAGE_BPS = 300;
const EXIT_SLIPPAGE_BPS = 1_000;

const Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "a Solana address");
export const StartHuntInput = z.strictObject({ hunt: HuntInput });
export const LiveHuntInput = z.strictObject({ trial: z.string().max(40), wallet: Address, confirm: z.string().max(40) });
export const AnswerAskInput = z.strictObject({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/, "a transaction signature") });

/** The feed's lists, refreshed one at a time so a step costs one request. */
export class TokenLists {
  private readonly kept = new Map<ListName, { at: number; tokens: Token[] }>();
  constructor(
    private readonly feed: TokenFeed,
    private readonly clock: Clock,
  ) {}
  private refresh = async (name: ListName): Promise<void> => {
    this.kept.set(name, { at: this.clock.now(), tokens: await this.feed.list(name) });
  };
  /** Every known token no older than two rounds. `all` fills every list first, for a preview. */
  async tokens(all: boolean): Promise<Token[]> {
    const now = this.clock.now();
    const stale = LISTS.filter((n) => now - (this.kept.get(n)?.at ?? -Infinity) >= LIST_MS).sort((a, b) => (this.kept.get(a)?.at ?? 0) - (this.kept.get(b)?.at ?? 0));
    // One list failing leaves the others to go on; with nothing recent at all, say so.
    const tried = await Promise.allSettled((all ? stale : stale.slice(0, 1)).map(this.refresh));
    const failed = tried.find((r) => r.status === "rejected");
    if (failed !== undefined && ![...this.kept.values()].some((k) => now - k.at < LIST_MS * 3)) throw failed.reason;
    const seen = new Map<string, Token>();
    for (const k of [...this.kept.values()].sort((a, b) => a.at - b.at)) if (now - k.at < LIST_MS * 3) for (const t of k.tokens) seen.set(t.mint, t);
    return [...seen.values()];
  }
}

export interface HuntDeps {
  repo: HuntRepository;
  feed: TokenFeed;
  lists: TokenLists;
  /** Null: live hunts are off on this server. */
  chain: ChainReader | null;
  clock: Clock;
  random: () => Random;
  notify: Pick<NotifyService, "system">;
  wake: () => void;
}

export const sol = (v: bigint): string => {
  const abs = (v < 0n ? -v : v).toString().padStart(10, "0");
  return `${v < 0n ? "-" : ""}${abs.slice(0, -9)}.${abs.slice(-9).replace(/0+$/, "").padEnd(2, "0").slice(0, 6)}`;
};
const notFound = (what: string): AppError => appError("not_found", `no such ${what}`, { fix: "list_token_hunts shows yours" });
const feedDown = (e: unknown): AppError => {
  if (!(e instanceof FeedError || e instanceof NoRoute)) console.error(`hunts: ${e instanceof Error ? `${e.name}: ${e.message}` : "failed"}`);
  return appError("internal", e instanceof FeedError || e instanceof NoRoute ? e.message : "the token feed could not be reached", { fix: "try again in a minute" });
};
const specOf = (r: HuntRow): Hunt => HuntInput.parse(JSON.parse(r.specJson));

const tokenView = (t: Token, now: number) => ({ mint: t.mint, symbol: t.symbol, launchpad: t.launchpad, icon: t.icon, age_min: Math.max(0, Math.floor((now - t.createdAt) / 60_000)), stage: t.graduated ? "graduated" : "curve", mcap_usd: Math.round(t.mcap), liquidity_usd: Math.round(t.liquidity), holders: t.holders, volume_1h_usd: Math.round(t.volume1h), change_5m_pct: Number(t.change5m.toFixed(1)) });

export class HuntService {
  constructor(private readonly d: HuntDeps) {}

  /** What the filters let through now, and which one turned the others away. */
  async preview(h: Hunt): Promise<Result<unknown>> {
    let tokens: Token[];
    try {
      tokens = await this.d.lists.tokens(true);
    } catch (e) {
      return fail(feedDown(e));
    }
    const now = this.d.clock.now();
    const away = new Map<Filter, number>();
    const matches: Token[] = [];
    for (const t of tokens) {
      const f = refusedBy(h, t, now);
      if (f === null) matches.push(t);
      else away.set(f, (away.get(f) ?? 0) + 1);
    }
    matches.sort((a, b) => b.volume5m - a.volume5m);
    return ok({ at: now, looked_at: tokens.length, matched: matches.length, turned_away: FILTERS.filter((f) => away.has(f)).map((f) => ({ filter: f, tokens: away.get(f) ?? 0 })), tokens: matches.slice(0, 12).map((t) => tokenView(t, now)) });
  }

  private view(r: HuntRow) {
    const h = specOf(r);
    const s = decodeHunt(r.stateJson);
    const start = BigInt(Math.round(h.guardrails.bankroll_sol * 1e9));
    const needs = trialNeeds(s);
    const equity = equityOf(s);
    return {
      id: r.id,
      name: r.name,
      mode: r.mode,
      label: r.mode === "paper" ? "Simulated" : "Live, signed by you",
      status: r.status,
      reason: r.reason,
      hunt: h,
      wallet: r.wallet,
      created_at: r.createdAt,
      ended_at: r.endedAt,
      last_at: s.lastAt,
      why: s.why,
      matched: s.matched,
      looked_at: s.scanned,
      start_sol: sol(start),
      equity_sol: sol(equity),
      cash_sol: sol(s.cash),
      pnl_sol: sol(equity - start),
      realised_sol: sol(s.net),
      loss_line_sol: sol(lossLine(h)),
      day_line_sol: sol(s.dayStart - BigInt(Math.round(h.guardrails.daily_loss_sol * 1e9))),
      trades_today: s.tradesToday,
      losses_in_row: s.lossesInRow,
      closed: s.closed,
      wins: s.wins,
      held: s.held.map((p) => ({ mint: p.mint, symbol: p.symbol, cost_sol: sol(p.cost), change_pct: Number((p.markBps / 100 - 100).toFixed(1)), opened_at: p.openedAt, priced: p.missingSince === null && p.stuckSince === null })),
      asks: r.status === "stopped" ? [] : s.asks.map((a) => ({ id: a.id, kind: a.kind, mint: a.mint, symbol: a.symbol, amount_sol: a.kind === "buy" ? sol(a.amount) : null, exit: a.exit, at: a.at, expires_at: a.kind === "buy" ? a.at + ASK_MS : null })),
      trial: r.mode === "live" ? null : { ran_ms: s.ranMs, needs_ms: TRIAL_MS, trades: s.closed, needs_trades: TRIAL_TRADES, needs, passed: needs.length === 0 },
      live_open: this.d.chain !== null && mayGoLive(h),
    };
  }

  list = async (userId: string) => (await this.d.repo.list(userId)).map((r) => this.view(r));

  async get(userId: string, id: string): Promise<Result<unknown>> {
    const r = await this.d.repo.get(userId, id);
    if (r === null) return fail(notFound("hunt"));
    const [trades, points] = await Promise.all([this.d.repo.trades(id, 100), this.d.repo.points(id, 1_000)]);
    return ok({
      ...this.view(r),
      trades: trades.map((t) => ({ mint: t.mint, symbol: t.symbol, cost_sol: sol(BigInt(t.cost)), pnl_sol: sol(BigInt(t.proceeds) - BigInt(t.cost)), opened_at: t.opened_at, closed_at: t.closed_at, exit: t.exit })),
      points: points.map((p) => ({ at: p.at, equity_sol: sol(BigInt(p.equity)) })),
    });
  }

  private async launch(userId: string, h: Hunt, mode: "paper" | "live", wallet: string | null, trialId: string | null): Promise<Result<unknown>> {
    const now = this.d.clock.now();
    const id = newId("hunt", this.d.random());
    const started = await this.d.repo.start({ id, userId, name: h.name, specJson: JSON.stringify(h), mode, wallet, trialId, stateJson: encodeHunt(newHunt(h, now)), createdAt: now }, MAX_HUNTS);
    if (!started) return fail(appError("limit_reached", `at most ${String(MAX_HUNTS)} hunts can run at once`, { fix: "stop one first" }));
    this.d.wake();
    return ok({ hunt: id, mode });
  }

  start = (userId: string, i: z.output<typeof StartHuntInput>): Promise<Result<unknown>> => this.launch(userId, i.hunt, "paper", null, null);

  /** MN-PF-3. Reached only from the web app's own route. The rules are the trial's own, copied. */
  async startLive(userId: string, i: z.output<typeof LiveHuntInput>): Promise<Result<unknown>> {
    if (this.d.chain === null) return fail(appError("conflict", "live pump.fun trading is not open on this server", { fix: "keep it on paper" }));
    if (i.confirm !== LIVE_CONFIRMATION) return fail(appError("invalid_input", `type ${LIVE_CONFIRMATION} to confirm`, { path: "confirm" }));
    const r = await this.d.repo.get(userId, i.trial);
    if (r?.mode !== "paper") return fail(notFound("trial"));
    if (!mayGoLive(specOf(r))) return fail(appError("conflict", "only pump.fun tokens can be traded for real; this one takes other launchpads", { path: "trial", fix: "run a trial with pump.fun alone" }));
    if (trialNeeds(decodeHunt(r.stateJson)).length > 0) return fail(appError("conflict", "this trial has not passed", { path: "trial", fix: "get_token_hunt shows what is left" }));
    return this.launch(userId, specOf(r), "live", i.wallet, r.id);
  }

  async stop(userId: string, id: string): Promise<Result<unknown>> {
    await this.d.repo.requestStop(userId, id, this.d.clock.now());
    const r = await this.d.repo.get(userId, id);
    if (r === null) return fail(notFound("hunt"));
    if (r.status === "stopping") this.d.wake();
    return ok({ hunt: id, status: r.status });
  }

  private async asked(userId: string, id: string, askId: string): Promise<Result<{ row: HuntRow; state: HuntState; a: Ask; wallet: string; chain: ChainReader }>> {
    const row = await this.d.repo.get(userId, id);
    if (row === null || row.wallet === null || this.d.chain === null) return fail(notFound("hunt"));
    const state = decodeHunt(row.stateJson);
    const a = state.asks.find((x) => x.id === askId);
    if (a === undefined || row.status === "stopped") return fail(appError("conflict", "this request is no longer open", { fix: "wait for the next one" }));
    return ok({ row, state, a, wallet: row.wallet, chain: this.d.chain });
  }

  /** The unsigned swap for one request, quoted now (MN-PF-2, MN-PF-4). */
  async build(userId: string, id: string, askId: string): Promise<Result<unknown>> {
    const r = await this.asked(userId, id, askId);
    if (!r.ok) return r;
    const { a, row, wallet } = r.value;
    if (a.kind === "buy" && this.d.clock.now() - a.at >= ASK_MS) return fail(appError("conflict", "this request ran out", { fix: "wait for the next one" }));
    if (!mayGoLive(specOf(row))) return fail(appError("conflict", "only pump.fun tokens can be traded for real"));
    try {
      const buying = a.kind === "buy";
      const q = await this.d.feed.quote(buying ? SOL_MINT : a.mint, buying ? a.mint : SOL_MINT, a.amount, buying ? SLIPPAGE_BPS : EXIT_SLIPPAGE_BPS);
      if (buying) {
        const back = await this.d.feed.quote(a.mint, SOL_MINT, q.out, SLIPPAGE_BPS);
        if (roundTripBps(a.amount, back.out) > specOf(row).guardrails.max_round_trip_pct * 100) return fail(appError("conflict", "it now costs too much to sell back", { fix: "let this one go" }));
      }
      return ok({ transaction: await this.d.feed.swap(q, wallet), wallet, receives: buying ? null : sol(q.out) });
    } catch (e) {
      return fail(feedDown(e));
    }
  }

  /** Passes on the swap for one open request, signed by the hunt's own wallet (MN-PV-5). Safe to ask twice. */
  async relay(userId: string, id: string, askId: string, signed: string): Promise<Result<unknown>> {
    const r = await this.asked(userId, id, askId);
    if (!r.ok) return r;
    const { a, wallet, chain } = r.value;
    const s = await signedSwap(signed, wallet);
    if (!s.ok) return fail(appError("invalid_input", `that is not the signed trade: ${s.problem}`, { path: "transaction", fix: "sign the one just prepared" }));
    try {
      const landed = async (): Promise<boolean> => (await chain.moved(s.signature, wallet, a.mint)) !== null;
      if (await landed()) return ok({ signature: s.signature });
      if (a.kind === "buy" && this.d.clock.now() - a.at >= ASK_MS) return fail(appError("conflict", "this request ran out", { fix: "wait for the next one" }));
      // Refused as too old may mean that it landed earlier, so the chain has the last word.
      if (!(await chain.relay(signed)) && !(await landed())) return fail(appError("conflict", "Solana did not take the trade, and nothing was spent", { fix: "sign it again" }));
      return ok({ signature: s.signature });
    } catch (e) {
      return fail(feedDown(e));
    }
  }

  /** Books a signed trade from what the chain shows, never from what the page says. */
  async confirm(userId: string, id: string, askId: string, signature: string): Promise<Result<unknown>> {
    const r = await this.asked(userId, id, askId);
    if (!r.ok) return r;
    const { row, state, a, wallet, chain } = r.value;
    if (await this.d.repo.signatureUsed(signature)) return fail(appError("conflict", "that transaction is already booked"));
    try {
      const m = await chain.moved(signature, wallet, a.mint);
      if (m === null) return ok({ booked: false, waiting: true });
      if (m.failed || m.at + 5_000 < a.at) return fail(appError("conflict", "that transaction did not make this trade", { fix: "try again" }));
      const now = this.d.clock.now();
      const f = chainFill(state, a, m, now);
      if (f === null) return fail(appError("conflict", "that transaction did not make this trade", { fix: "try again" }));
      const booked = await this.d.repo.write(row, { stateJson: encodeHunt(f.state), nextAt: now, closed: f.closed, signature: { signature, askId } });
      return ok({ booked, waiting: !booked });
    } catch (e) {
      return fail(feedDown(e));
    }
  }

  async decline(userId: string, id: string, askId: string): Promise<Result<unknown>> {
    const r = await this.asked(userId, id, askId);
    if (!r.ok) return r;
    const now = this.d.clock.now();
    const out = declined(r.value.state, r.value.a, now);
    const done = await this.d.repo.write(r.value.row, { stateJson: encodeHunt(out.state), nextAt: now, closed: out.closed });
    return done ? ok({ declined: askId }) : fail(appError("conflict", "it changed while you answered", { fix: "try again" }));
  }

  running = (): Promise<boolean> => this.d.repo.running();

  /** One pass over every hunt that is due. The feed is read once for all of them. */
  async tickDue(): Promise<void> {
    const rows = await this.d.repo.due(this.d.clock.now(), 50);
    if (rows.length === 0) return;
    let tokens: Token[] = [];
    let prices: Map<string, number> | null = null;
    try {
      tokens = await this.d.lists.tokens(false);
      const mints = [...new Set(rows.flatMap((r) => decodeHunt(r.stateJson).held.map((p) => p.mint)))];
      prices = new Map(mints.length === 0 ? [] : (await this.d.feed.tokens(mints)).map((t) => [t.mint, t.usd]));
    } catch (e) {
      console.error("hunts: feed", e instanceof Error ? e.message : "failed");
    }
    for (const r of rows) await this.step(r, tokens, prices).catch((e: unknown) => console.error(`hunts: ${r.id}: ${e instanceof Error ? e.message : "failed"}`));
  }

  private async tell(r: HuntRow, severity: "info" | "notable" | "urgent", title: string, body: string): Promise<void> {
    await this.d.notify.system(r.userId, { source: "system", severity, title: `${r.name}: ${title}`.slice(0, 80), body: `${r.mode === "live" ? "Live" : "Simulated"}. ${body}`.slice(0, 500), links: {} }).catch(() => undefined);
  }

  private async step(row: HuntRow, tokens: readonly Token[], prices: ReadonlyMap<string, number> | null): Promise<void> {
    const h = specOf(row);
    const now = this.d.clock.now();
    let at = { id: row.id, rev: row.rev };
    let s: HuntState = { ...observe(decodeHunt(row.stateJson), prices, now), scanned: prices === null ? 0 : tokens.length, matched: tokens.filter((t) => refusedBy(h, t, now) === null).length };
    /** One write per change (MN-PF-5). False: another writer got there first, so this step is over. */
    const save = async (state: HuntState, more: Partial<HuntWrite> = {}): Promise<boolean> => {
      const done = await this.d.repo.write(at, { stateJson: encodeHunt(state), nextAt: now + STEP_MS, ...more });
      at = { id: at.id, rev: at.rev + 1 };
      s = state;
      return done;
    };
    for (let round = 0; round < ROUNDS; round += 1) {
      const n = next(h, s, prices === null ? [] : tokens, row.status === "stopping", now);
      if (n.kind === "wait") {
        s = { ...s, why: prices === null ? "The token feed is not answering. Waiting." : n.why };
        break;
      }
      if (n.kind === "end") {
        const why = n.outcome === "stopped" ? "Stopped by you." : "Reached the total loss limit.";
        if (await save({ ...s, asks: [], why }, { end: why, point: { at: now, equity: equityOf(s) } })) await this.tell(row, n.outcome === "stopped" ? "info" : "urgent", "stopped", why);
        return;
      }
      if (n.kind === "sell") {
        if (!(await this.sell(row, n.held.mint, n.exit, s, now, save))) return;
        continue;
      }
      if (!(await this.buy(row, h, n.token, n.size, s, now, save))) return;
    }
    await save(s, { point: { at: now - (now % POINT_MS), equity: equityOf(s) } });
  }

  private async sell(row: HuntRow, mint: string, exit: NonNullable<Ask["exit"]>, s: HuntState, now: number, save: (s: HuntState, more?: { closed?: Closed | null }) => Promise<boolean>): Promise<boolean> {
    const p = s.held.find((q) => q.mint === mint);
    if (p === undefined) return true;
    if (row.mode === "live" && exit !== "no_price") {
      const a: Ask = { id: newId("ask", this.d.random()), kind: "sell", mint, symbol: p.symbol, amount: p.tokens, usd: p.entryUsd, exit, at: now };
      if (!(await save({ ...ask(s, a), why: `Waiting for you to sign the sale of ${p.symbol}.` }))) return false;
      await this.tell(row, "urgent", `sign to sell ${p.symbol}`, "Your exit was reached. Nothing is sold until you sign in your wallet.");
      return true;
    }
    let out = 0n;
    if (exit !== "no_price")
      try {
        out = (await this.d.feed.quote(mint, SOL_MINT, p.tokens, EXIT_SLIPPAGE_BPS)).out;
      } catch (e) {
        // Nobody will take it, or no answer: the ten-minute clock runs either way (MN-PF-4).
        if (!(e instanceof NoRoute)) return save({ ...s, why: `Could not price the sale of ${p.symbol}. Trying again.` }).then(() => false);
        return save({ ...stuck(s, mint, now), why: `Nobody will buy ${p.symbol} right now. Trying again.` }).then(() => false);
      }
    const f = paperSell(s, p, out, exit, now);
    return save(f.state, { closed: f.closed });
  }

  private async buy(row: HuntRow, h: Hunt, t: Token, size: bigint, s: HuntState, now: number, save: (s: HuntState, more?: { nextAt: number }) => Promise<boolean>): Promise<boolean> {
    try {
      // The list may be a minute old, which is an age here: look again before paying.
      const fresh = (await this.d.feed.tokens([t.mint]))[0];
      if (fresh === undefined || refusedBy(h, fresh, now) !== null) return await save(skipped(s, t.mint, now));
      const q = await this.d.feed.quote(SOL_MINT, t.mint, size, SLIPPAGE_BPS);
      const back = await this.d.feed.quote(t.mint, SOL_MINT, q.out, SLIPPAGE_BPS);
      if (roundTripBps(size, back.out) > h.guardrails.max_round_trip_pct * 100) return await save(skipped(s, t.mint, now));
      if (row.mode === "paper") return await save({ ...paperBuy(s, fresh, size, q.out, now), why: `Bought ${fresh.symbol}.` });
      const a: Ask = { id: newId("ask", this.d.random()), kind: "buy", mint: fresh.mint, symbol: fresh.symbol, amount: size, usd: fresh.usd, exit: null, at: now };
      if (!(await save({ ...ask(s, a), why: `Waiting for you to sign the purchase of ${fresh.symbol}.` }))) return false;
      await this.tell(row, "urgent", `sign to buy ${fresh.symbol}`, `${sol(size)} SOL. The request lasts 90 seconds.`);
      return true;
    } catch (e) {
      if (e instanceof NoRoute) return save(skipped(s, t.mint, now));
      return save({ ...s, why: e instanceof FeedError ? "The token feed is busy. Trying again." : "The token feed did not answer. Trying again." }, { nextAt: now + RETRY_MS }).then(() => false);
    }
  }
}

export { LAMPORTS };
