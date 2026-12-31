import { step as logged, tidy } from "../core/step-log.js";
import type { LogStep } from "../model/steps.js";
import { z } from "zod";
import { mayCopy, watched, ask, ASK_MS, chainFill, declined, decodeHunt, encodeHunt, entryFor, equityOf, factsOf, FILTERS, HuntInput, LAMPORTS, lossLine, mayGoLive, newHunt, next, observe, paperBuy, paperSell, refusedBy, roundTripBps, skipped, stuck, TRIAL_MS, TRIAL_TRADES, trialNeeds, type Ask, type Closed, type Filter, type Hunt, type HuntState, type Token } from "../core/hunt.js";
import type { HuntFigure } from "../core/portfolio.js";
import { MAX_SOURCE } from "../core/script/lexer.js";
import { parseTokenFile, toTokenSource } from "../core/token-file.js";
import type { Random } from "../core/random.js";
import { appError, fail, ok, type AppError, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { FeedError, LISTS, NoRoute, signedSwap, SOL_MINT, type ChainReader, type ListName, type TokenFeed, type WalletReader } from "../platform/jupiter.js";
import type { HuntRepository, HuntRow, HuntWrite } from "../repository/hunts.js";
import { LIVE_CONFIRMATION } from "./execution.js";
import type { NotifyService } from "./notify.js";

// Token hunts (SPEC.md "Pump.fun"): what a person asks for, and the worker's step. On paper a
// step fills at the swap service's own quote; live it asks the person, whose wallet signs.

const MAX_HUNTS = 3;
const STEP_MS = 20_000;
/** Sooner, and off the beat of the other hunts, when the feed's limit cut a purchase short. */
const RETRY_MS = 7_000;
/** A copy looks twice as often: what it follows is timed. */
const COPY_MS = 10_000;
const LIST_MS = 60_000;
const POINT_MS = 300_000;
/** Trades one step may make before it lets the others have a turn. */
const ROUNDS = 4;
const SLIPPAGE_BPS = 300;
const EXIT_SLIPPAGE_BPS = 1_000;

const Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "a Solana address");
/** A strategy file with values for its variables, or the older form: filters as data. */
export const StartHuntInput = z.strictObject({ source: z.string().min(1).max(MAX_SOURCE).optional(), params: z.record(z.string().max(60), z.union([z.number(), z.boolean()])).optional(), hunt: z.unknown().optional() });
const Stored = z.object({ source: z.string(), params: z.record(z.string(), z.union([z.number(), z.boolean()])).optional() });
type Spec = { readonly hunt: Hunt; readonly specJson: string };
/** The hunt a caller asks for, checked, and how it is kept. */
export function specFrom(i: z.output<typeof StartHuntInput>): Result<Spec> {
  if (i.source !== undefined) {
    if (i.hunt !== undefined) return fail(appError("invalid_input", "send source or hunt, not both", { path: "hunt" }));
    const r = parseTokenFile(i.source, i.params);
    if (r.ok) return ok({ hunt: r.hunt, specJson: JSON.stringify({ source: i.source, ...(i.params === undefined ? {} : { params: i.params }) }) });
    const issue = r.issues[0];
    return fail(appError("invalid_input", `line ${String(issue?.line ?? 1)}: ${issue?.message ?? "the file cannot be read"}`, { path: "source", fix: "get_playbook_schema has the language for tokens and examples" }));
  }
  const h = HuntInput.safeParse(i.hunt);
  if (h.success) return ok({ hunt: h.data, specJson: JSON.stringify(h.data) });
  const issue = h.error.issues[0];
  return fail(appError("invalid_input", issue?.message ?? "not a hunt", { path: ["hunt", ...(issue?.path ?? [])].join("."), fix: "send a strategy file as source: get_playbook_schema shows how to write one" }));
}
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
  /** Reads what any wallet did. Null: tokens cannot be copied on this server. */
  wallets: WalletReader | null;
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
/** Throws on a row that does not parse: a hunt never trades on guessed rules. */
const specOf = (r: Pick<HuntRow, "specJson">): Hunt => {
  const json: unknown = JSON.parse(r.specJson);
  const file = Stored.safeParse(json);
  if (!file.success) return HuntInput.parse(json);
  const h = parseTokenFile(file.data.source, file.data.params);
  if (!h.ok) throw new Error(`a saved token file no longer reads: ${h.issues[0]?.message ?? ""}`);
  return h.hunt;
};
/** What a page needs to show the file and its variables. An older setup is shown as the file that trades the same way. */
export function fileOfHunt(r: Pick<HuntRow, "specJson">, h: Hunt) {
  const file = Stored.safeParse(JSON.parse(r.specJson));
  const source = file.success ? file.data.source : toTokenSource(h);
  const read = h.script !== undefined ? { ok: true as const, hunt: { ...h, script: h.script } } : parseTokenFile(source);
  return { source, params: file.success ? (file.data.params ?? {}) : {}, older: !file.success, about: read.ok ? read.hunt.script.about : "" };
}

const tokenView = (t: Token, now: number) => ({ mint: t.mint, symbol: t.symbol, launchpad: t.launchpad, icon: t.icon, age_min: Math.max(0, Math.floor((now - t.createdAt) / 60_000)), stage: t.graduated ? "graduated" : "curve", mcap_usd: Math.round(t.mcap), liquidity_usd: Math.round(t.liquidity), holders: t.holders, volume_1h_usd: Math.round(t.volume1h), change_5m_pct: Number(t.change5m.toFixed(1)) });

/** What changed between two states of a run, as steps for its log. */
export function changesOf(a: HuntState, b: HuntState, closed: Closed | null): LogStep[] {
  const thread = (p: { mint: string; openedAt: number }): string => `${p.mint.slice(0, 8)}@${String(p.openedAt)}`;
  const sols = (v: bigint): number => Number(v) / 1e9;
  const sent = b.asks.filter((q) => !a.asks.some((o) => o.id === q.id));
  const opened = b.held.filter((p) => !a.held.some((o) => o.mint === p.mint));
  return [
    ...sent.map((q) => logged("order", `sign to ${q.kind}`, `Waiting for you to sign to ${q.kind} ${q.symbol}.`, { symbol: q.symbol, signals: q.plan?.because ?? [] })),
    ...opened.flatMap((p) => {
      const signals = p.plan?.because ?? [];
      const about = { symbol: p.symbol, thread: thread(p), signals };
      return [
        ...signals.map((n) => logged("signal", n, `"${n}" was on for ${p.symbol}.`, { ...about, values: { on: 1 } })),
        logged("decision", "buy", `${signals.length === 0 ? "It matched" : signals.join(", ")}.`, { ...about, ...(p.plan === null ? {} : { values: tidy({ stop_pct: p.plan.stopBps / 100, target_pct: p.plan.takeBps === null ? null : p.plan.takeBps / 100, trail_pct: p.plan.trailBps === null ? null : p.plan.trailBps / 100, hold_minutes: p.plan.holdMin }) }) }),
        logged("fill", "opened", `Bought ${p.symbol}.`, { ...about, values: { cost_sol: sols(p.cost), price_usd: Number(p.entryUsd.toPrecision(8)) } }),
      ];
    }),
    ...(closed === null
      ? []
      : [logged("fill", "closed", `Sold ${closed.symbol} (${closed.exit.replaceAll("_", " ")}).`, { symbol: closed.symbol, thread: thread(closed), signals: a.held.find((p) => p.mint === closed.mint)?.plan?.because ?? [], values: { pnl: sols(closed.proceeds - closed.cost) } })]),
  ];
}

/** Losing sight of the wallet, and finding it again, said once each. */
const sightOf = (a: HuntState, b: HuntState, first: boolean): LogStep[] =>
  !first || a.follow === null || b.follow === null || a.follow.blind === b.follow.blind
    ? []
    : [b.follow.blind ? logged("note", "wallet not read", "The wallet's trades could not be read. What is held keeps its stop, and nothing new is copied.") : logged("note", "wallet read again", "The wallet's trades can be read again.")];

export class HuntService {
  constructor(private readonly d: HuntDeps) {}

  /** What the filters let through now, and which one turned the others away. */
  async previewInput(i: z.output<typeof StartHuntInput>): Promise<Result<unknown>> {
    const s = specFrom(i);
    return s.ok ? this.preview(s.value.hunt) : s;
  }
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
    const score = (t: Token): number => entryFor(h, t, now)?.score ?? 0;
    matches.sort((a, b) => score(b) - score(a) || b.volume5m - a.volume5m);
    const { script } = h;
    // How many tokens each of the file's signals is true for: the smallest is what holds it back.
    const mine = tokens.filter((t) => h.filters.launchpads.includes(t.launchpad)).map((t) => new Set(script?.signs(factsOf(t, now)) ?? []));
    const signals = (script?.signals ?? []).map((name) => ({ name, tokens: mine.filter((s) => s.has(name)).length }));
    return ok({ at: now, looked_at: tokens.length, matched: matches.length, turned_away: FILTERS.filter((f) => away.has(f)).map((f) => ({ filter: f, tokens: away.get(f) ?? 0 })), signals, tokens: matches.slice(0, 12).map((t) => ({ ...tokenView(t, now), because: entryFor(h, t, now)?.plan?.because ?? [] })) });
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
      hunt: HuntInput.parse({ name: h.name, filters: h.filters, entry: h.entry, exit: h.exit, guardrails: h.guardrails, ...(h.follow === undefined ? {} : { follow: h.follow }) }),
      file: fileOfHunt(r, h),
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
      held: s.held.map((p) => ({ mint: p.mint, symbol: p.symbol, cost_sol: sol(p.cost), change_pct: Number((p.markBps / 100 - 100).toFixed(1)), opened_at: p.openedAt, priced: p.missingSince === null && p.stuckSince === null, because: p.plan?.because ?? [] })),
      asks: r.status === "stopped" ? [] : s.asks.map((a) => ({ id: a.id, kind: a.kind, mint: a.mint, symbol: a.symbol, amount_sol: a.kind === "buy" ? sol(a.amount) : null, exit: a.exit, at: a.at, expires_at: a.kind === "buy" ? a.at + ASK_MS : null })),
      trial: r.mode === "live" || h.follow !== undefined ? null : { ran_ms: s.ranMs, needs_ms: TRIAL_MS, trades: s.closed, needs_trades: TRIAL_TRADES, needs, passed: needs.length === 0 },
      live_open: this.d.chain !== null && mayGoLive(h),
    };
  }

  list = async (userId: string) => (await this.d.repo.list(userId)).map((r) => this.view(r));
  /** Those that copy a wallet. */
  copies = async (userId: string) => (await this.list(userId)).filter((v) => v.hunt.follow !== undefined);

  /** Each hunt's recorded bankroll and equity in lamports, for the portfolio. No feed or chain call. */
  async huntFigures(userId: string): Promise<HuntFigure[]> {
    return (await this.d.repo.list(userId)).map((r): HuntFigure => {
      const h = specOf(r);
      const start = BigInt(Math.round(h.guardrails.bankroll_sol * 1e9));
      return { id: r.id, name: r.name, mode: r.mode, status: r.status, createdAt: r.createdAt, starting: start, equity: equityOf(decodeHunt(r.stateJson)) };
    });
  }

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

  private async launch(userId: string, { hunt: h, specJson }: Spec, mode: "paper" | "live", wallet: string | null, trialId: string | null): Promise<Result<{ hunt: string; mode: "paper" | "live" }>> {
    if (h.follow !== undefined && this.d.wallets === null) return fail(appError("conflict", "copying a wallet on Pump.fun is not set up on this server: it needs a Solana RPC address", { path: "wallet", fix: "copy a wallet on Phoenix instead" }));
    const now = this.d.clock.now();
    const id = newId("hunt", this.d.random());
    const started = await this.d.repo.start({ id, userId, name: h.name, specJson, mode, wallet, trialId, stateJson: encodeHunt(newHunt(h, now)), createdAt: now }, MAX_HUNTS);
    if (!started) return fail(appError("limit_reached", `at most ${String(MAX_HUNTS)} hunts can run at once`, { fix: "stop one first" }));
    this.d.wake();
    return ok({ hunt: id, mode });
  }

  /** A hunt that buys only what a wallet buys. Paper, whatever happens later (MN-WL-4). */
  launchCopy = (userId: string, hunt: Hunt) => this.launch(userId, { hunt, specJson: JSON.stringify(hunt) }, "paper", null, null);

  async start(userId: string, i: z.output<typeof StartHuntInput>): Promise<Result<unknown>> {
    const s = specFrom(i);
    return s.ok ? this.launch(userId, s.value, "paper", null, null) : s;
  }

  /** MN-PF-3. Reached only from the web app's own route. The rules are the trial's own, copied. */
  async startLive(userId: string, i: z.output<typeof LiveHuntInput>): Promise<Result<unknown>> {
    if (this.d.chain === null) return fail(appError("conflict", "live pump.fun trading is not open on this server", { fix: "keep it on paper" }));
    if (i.confirm !== LIVE_CONFIRMATION) return fail(appError("invalid_input", `type ${LIVE_CONFIRMATION} to confirm`, { path: "confirm" }));
    const r = await this.d.repo.get(userId, i.trial);
    if (r?.mode !== "paper") return fail(notFound("trial"));
    if (!mayGoLive(specOf(r))) return fail(appError("conflict", "only pump.fun tokens can be traded for real; this one takes other launchpads", { path: "trial", fix: "run a trial with pump.fun alone" }));
    if (trialNeeds(decodeHunt(r.stateJson)).length > 0) return fail(appError("conflict", "this trial has not passed", { path: "trial", fix: "get_token_hunt shows what is left" }));
    return this.launch(userId, { hunt: specOf(r), specJson: r.specJson }, "live", i.wallet, r.id);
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
      const booked = await this.d.repo.write(row, { stateJson: encodeHunt(f.state), nextAt: now, closed: f.closed, signature: { signature, askId }, log: { at: now, steps: changesOf(state, f.state, f.closed) } });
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
    const done = await this.d.repo.write(r.value.row, { stateJson: encodeHunt(out.state), nextAt: now, closed: out.closed, log: { at: now, steps: [logged("decision", "you declined", `You did not sign to ${r.value.a.kind} ${r.value.a.symbol}.`, { symbol: r.value.a.symbol }), ...changesOf(r.value.state, out.state, out.closed)] } });
    return done ? ok({ declined: askId }) : fail(appError("conflict", "it changed while you answered", { fix: "try again" }));
  }

  running = (): Promise<boolean> => this.d.repo.running();

  /** One pass over every hunt that is due. The feed is read once for all of them. */
  async tickDue(): Promise<void> {
    const rows = await this.d.repo.due(this.d.clock.now(), 50);
    if (rows.length === 0) return;
    let tokens: Token[] = [];
    let held: Map<string, Token> | null = null;
    try {
      tokens = await this.d.lists.tokens(false);
      const mints = [...new Set(rows.flatMap((r) => decodeHunt(r.stateJson).held.map((p) => p.mint)))];
      held = new Map(mints.length === 0 ? [] : (await this.d.feed.tokens(mints)).map((t) => [t.mint, t]));
    } catch (e) {
      console.error("hunts: feed", e instanceof Error ? e.message : "failed");
    }
    for (const r of rows) await this.step(r, tokens, held).catch((e: unknown) => console.error(`hunts: ${r.id}: ${e instanceof Error ? e.message : "failed"}`));
  }

  private async tell(r: HuntRow, severity: "info" | "notable" | "urgent", title: string, body: string): Promise<void> {
    await this.d.notify.system(r.userId, { source: "system", severity, title: `${r.name}: ${title}`.slice(0, 80), body: `${r.mode === "live" ? "Live" : "Simulated"}. ${body}`.slice(0, 500), links: {} }).catch(() => undefined);
  }

  private async step(row: HuntRow, tokens: readonly Token[], held: ReadonlyMap<string, Token> | null): Promise<void> {
    const prices = held === null ? null : new Map([...held].map(([mint, t]) => [mint, t.usd]));
    const h = specOf(row);
    const before = decodeHunt(row.stateJson);
    const { follow } = h;
    let copying: ReturnType<typeof watched> = before;
    if (follow !== undefined) {
      const read = await this.wallet(follow.wallet, before.follow?.newest ?? null);
      copying = watched(h, before, read, this.d.clock.now());
      const mints = (copying.follow?.buys ?? []).map((b) => b.mint);
      // What it bought may be on none of the lists; its facts are asked for by name.
      tokens = mints.length === 0 ? [] : await this.d.feed.tokens(mints).catch(() => []);
    }
    const now = this.d.clock.now();
    let at = { id: row.id, rev: row.rev };
    let s: HuntState = { ...observe(copying, prices, now), scanned: prices === null ? 0 : tokens.length, matched: tokens.filter((t) => refusedBy(h, t, now) === null).length };
    /** One write per change (MN-PF-5). False: another writer got there first, so this step is over. */
    const save = async (state: HuntState, more: Partial<HuntWrite> = {}): Promise<boolean> => {
      const steps = [...sightOf(before, state, at.rev === row.rev), ...changesOf(s, state, more.closed ?? null), ...(more.end === undefined ? [] : [logged("limit", "stopped", more.end)])];
      const done = await this.d.repo.write(at, { stateJson: encodeHunt(state), nextAt: now + (follow === undefined ? STEP_MS : COPY_MS), log: { at: now, steps }, ...more });
      at = { id: at.id, rev: at.rev + 1 };
      s = state;
      return done;
    };
    for (let round = 0; round < ROUNDS; round += 1) {
      const n = next(h, s, prices === null ? [] : tokens, row.status === "stopping", now, held ?? new Map());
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
      if (!(await this.buy(row, h, n.token, s, now, save))) return;
    }
    await save(s, { point: { at: now - (now % POINT_MS), equity: equityOf(s) } });
  }

  private wallet = async (wallet: string, newest: string | null): Promise<Awaited<ReturnType<WalletReader["trades"]>> | null> => {
    if (this.d.wallets === null) return null;
    return this.d.wallets.trades(wallet, newest).catch((e: unknown) => {
      console.error("hunts: wallet", e instanceof Error ? e.message : "failed");
      return null;
    });
  };

  private async sell(row: HuntRow, mint: string, exit: NonNullable<Ask["exit"]>, s: HuntState, now: number, save: (s: HuntState, more?: { closed?: Closed | null }) => Promise<boolean>): Promise<boolean> {
    const p = s.held.find((q) => q.mint === mint);
    if (p === undefined) return true;
    if (row.mode === "live" && exit !== "no_price") {
      const a: Ask = { id: newId("ask", this.d.random()), kind: "sell", mint, symbol: p.symbol, amount: p.tokens, usd: p.entryUsd, exit, at: now, plan: null };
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

  private async buy(row: HuntRow, h: Hunt, t: Token, s: HuntState, now: number, save: (s: HuntState, more?: { nextAt: number }) => Promise<boolean>): Promise<boolean> {
    try {
      // The list may be a minute old, which is an age here: look again before paying.
      const fresh = (await this.d.feed.tokens([t.mint]))[0];
      const entry = fresh === undefined ? null : entryFor(h, fresh, now);
      if (fresh === undefined || entry === null) return await save(skipped(s, t.mint, now));
      const { size, plan } = entry;
      const why = plan === null || plan.because.length === 0 ? "" : ` Because: ${plan.because.join(", ")}.`;
      const q = await this.d.feed.quote(SOL_MINT, t.mint, size, SLIPPAGE_BPS);
      const back = await this.d.feed.quote(t.mint, SOL_MINT, q.out, SLIPPAGE_BPS);
      if (roundTripBps(size, back.out) > h.guardrails.max_round_trip_pct * 100) return await save(skipped(s, t.mint, now));
      // Asked last, with the clock as it is after every wait.
      if (!mayCopy(h, s, t.mint, size, q.out, this.d.clock.now())) return await save(skipped(s, t.mint, now));
      if (row.mode === "paper") return await save({ ...paperBuy(s, fresh, size, q.out, now, plan), why: `Bought ${fresh.symbol}.${why}`.slice(0, 300) });
      if (!mayGoLive(h)) throw new Error("this one may only trade on paper");
      const a: Ask = { id: newId("ask", this.d.random()), kind: "buy", mint: fresh.mint, symbol: fresh.symbol, amount: size, usd: fresh.usd, exit: null, at: now, plan };
      if (!(await save({ ...ask(s, a), why: `Waiting for you to sign the purchase of ${fresh.symbol}.` }))) return false;
      await this.tell(row, "urgent", `sign to buy ${fresh.symbol}`, `${sol(size)} SOL. The request lasts 90 seconds.${why}`);
      return true;
    } catch (e) {
      if (e instanceof NoRoute) return save(skipped(s, t.mint, now));
      return save({ ...s, why: e instanceof FeedError ? "The token feed is busy. Trying again." : "The token feed did not answer. Trying again." }, { nextAt: now + RETRY_MS }).then(() => false);
    }
  }
}

export { LAMPORTS };
