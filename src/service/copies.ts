import { z } from "zod";
import { decodeCopy, encodeCopy, follow, newCopy, CopyRules, type CopyState, type Mark } from "../core/copy.js";
import type { Place, WalletTrade } from "../model/wallet.js";
import { defaultPolicy, PolicyInput, tighter } from "../core/guardrails.js";
import { HuntInput, type Hunt } from "../core/hunt.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { price, size, usd } from "../model/fixed.js";
import { idSchema, newId, type IdSource } from "../model/ids.js";
import { BAR_MS, type ProgramRules } from "../model/venue.js";
import type { Clock } from "../platform/clock.js";
import { VenueError } from "../platform/garuda.js";
import { OWN_ACCOUNT } from "../platform/phoenix.js";
import type { CopyRepository, CopyRow } from "../repository/copies.js";
import type { MarketData } from "./execution.js";
import type { HuntService } from "./hunts.js";
import type { NotifyService } from "./notify.js";

// Copying a wallet, on paper (SPEC.md "Wider strategy language"). A Phoenix wallet's perpetuals run
// here; a Pump.fun wallet's tokens run as a token hunt that buys only what the wallet buys. Nothing
// this service is given can place an order (MN-WL-4).

const MAX_COPIES = 3;
const STEP_MS = 10_000;
const RETRY_MS = 20_000;
/** The bars a price is read from, and how old the last may be before it is no price at all. */
const PRICED = "5m";
const STALE_MS = 2 * BAR_MS[PRICED];
/** Paper dollars under Cognis's own outer limits: the person's guardrails sit inside them. */
const ACCOUNT: ProgramRules = OWN_ACCOUNT;

const Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "a Solana wallet address");
const pct = (min: number, max: number) => z.number().min(min).max(max);
const bps = (p: number): number => Math.round(p * 100);
const Common = { name: z.string().trim().min(1).max(60).optional(), wallet: Address };
export const StartCopyInput = z.discriminatedUnion("venue", [
  z.strictObject({
    venue: z.literal("phoenix"),
    ...Common,
    markets: z.array(z.string().regex(/^[A-Z0-9]{1,16}$/, "a market symbol, such as SOL")).max(20).default([]),
    max_delay_s: z.number().int().min(10).max(600).default(60),
    max_gap_pct: pct(0.05, 5).default(0.3),
    stop_pct: pct(0.1, 20).default(2),
    take_pct: pct(0.1, 100).nullable().default(null),
    max_hold_h: pct(0.1, 720).nullable().default(null),
    /** Only ever tighter than the defaults. */
    guardrails: PolicyInput.partial().optional(),
  }),
  z.strictObject({
    venue: z.literal("pumpfun"),
    ...Common,
    max_delay_s: z.number().int().min(10).max(600).default(60),
    max_gap_pct: pct(0.5, 50).default(10),
    stop_pct: pct(3, 90).default(20),
    take_pct: pct(3, 5_000).default(100),
    max_hold_h: pct(0.05, 168).default(6),
    guardrails: HuntInput.shape.guardrails.optional(),
  }),
]);
export type StartCopy = z.output<typeof StartCopyInput>;
export const CopyRef = z.strictObject({ copy: z.union([idSchema("copy"), idSchema("hunt")]) });

/** The filters that let through whatever the wallet buys, but a token whose maker can still print it or freeze it. */
const ANY_TOKEN = { min_age_min: 0, max_age_min: 1_000_000, min_liquidity_usd: 0, min_mcap_usd: 0, max_mcap_usd: 1e10, min_holders: 0, min_traders_1h: 0, min_volume_1h_usd: 0, max_dev_pct: 100, max_top_holders_pct: 100, safe_rights: true };
const huntOf = (i: Extract<StartCopy, { venue: "pumpfun" }>): Hunt =>
  HuntInput.parse({
    name: i.name ?? `Copy of ${i.wallet.slice(0, 4)}…${i.wallet.slice(-4)}`,
    filters: ANY_TOKEN,
    entry: { min_change_5m_pct: -100, max_change_5m_pct: 100_000, min_buy_share_pct: 0 },
    exit: { stop_loss_pct: i.stop_pct, take_profit_pct: i.take_pct, trailing_pct: null, max_hold_min: Math.max(2, Math.round(i.max_hold_h * 60)) },
    guardrails: i.guardrails ?? {},
    follow: { wallet: i.wallet, max_delay_s: i.max_delay_s, max_gap_pct: i.max_gap_pct },
  });

export interface CopyDeps {
  repo: CopyRepository;
  /** What a wallet did on Phoenix: reading only. */
  phoenix: { walletTrades(wallet: string, seen: Place | null): Promise<{ trades: WalletTrade[]; missed: boolean }> };
  data: Pick<MarketData, "live" | "markets">;
  hunts: Pick<HuntService, "launchCopy" | "copies" | "get" | "stop">;
  clock: Clock;
  random: () => IdSource;
  notify: Pick<NotifyService, "system">;
  wake: () => void;
}
const missing = (): Result<never> => fail(appError("not_found", "no such copy", { path: "copy", fix: "list_copies shows yours" }));
const LIMITS = "On paper only. It can enter late and at a worse price than the wallet, and past trades say nothing about the next.";

/** Current prices of these markets. One that cannot be read, or is old, is left out. */
export async function marksOf(data: Pick<MarketData, "live" | "markets">, clock: Clock, symbols: readonly string[]): Promise<Map<string, Mark>> {
  if (symbols.length === 0) return new Map();
  const listed = await data.markets().catch(() => []);
  const read = await Promise.allSettled(
    symbols.map(async (symbol): Promise<[string, Mark] | null> => {
      const m = listed.find((x) => x.symbol === symbol);
      if (m === undefined) return null;
      const last = (await data.live(symbol, PRICED)).at(-1);
      return last === undefined || last.close <= 0n || clock.now() - last.time > STALE_MS ? null : [symbol, { price: last.close, maxLeverage: m.maxLeverage, tradable: m.tradable }];
    }),
  );
  return new Map(read.flatMap((r) => (r.status === "fulfilled" && r.value !== null ? [r.value] : [])));
}

export class CopyService {
  constructor(private readonly d: CopyDeps) {}

  async start(userId: string, i: StartCopy): Promise<Result<unknown>> {
    if (i.venue === "pumpfun") {
      const r = await this.d.hunts.launchCopy(userId, huntOf(i));
      return r.ok ? ok({ copy: r.value.hunt, venue: i.venue, mode: "paper", label: "Simulated", note: LIMITS }) : r;
    }
    // Looked at once before starting, so a wrong address or a record that cannot be read is said now.
    let any: boolean;
    try {
      any = (await this.d.phoenix.walletTrades(i.wallet, null)).trades.length > 0;
    } catch (e) {
      return fail(appError("internal", e instanceof VenueError ? e.message : "Phoenix could not be reached", { fix: "try again in a minute" }));
    }
    if (!any) return fail(appError("conflict", "that wallet has no trades on Phoenix", { path: "wallet", fix: "check the address: it is the wallet's own, not a token's or a program's" }));
    const now = this.d.clock.now();
    const rules: CopyRules = {
      wallet: i.wallet,
      markets: [...new Set(i.markets)],
      maxDelayMs: i.max_delay_s * 1_000,
      maxGapBps: bps(i.max_gap_pct),
      stopBps: bps(i.stop_pct),
      takeBps: i.take_pct === null ? null : bps(i.take_pct),
      maxHoldMs: i.max_hold_h === null ? null : Math.round(i.max_hold_h * 3_600_000),
      policy: tighter(defaultPolicy(ACCOUNT), i.guardrails ?? {}),
    };
    const id = newId("copy", this.d.random());
    const name = i.name ?? `Copy of ${i.wallet.slice(0, 4)}…${i.wallet.slice(-4)}`;
    const started = await this.d.repo.start({ id, userId, name, rulesJson: JSON.stringify(CopyRules.parse(rules)), stateJson: encodeCopy(newCopy(ACCOUNT, now)), createdAt: now }, MAX_COPIES);
    if (!started) return fail(appError("limit_reached", `at most ${String(MAX_COPIES)} copies can run at once`, { fix: "stop one first" }));
    this.d.wake();
    return ok({ copy: id, venue: i.venue, mode: "paper", label: "Simulated", guardrails: rules.policy, note: LIMITS });
  }

  private view(r: CopyRow) {
    const c = CopyRules.parse(JSON.parse(r.rulesJson));
    const s: CopyState = decodeCopy(r.stateJson);
    const p = s.account.position;
    return {
      copy: r.id,
      venue: "phoenix",
      name: r.name,
      label: "Simulated",
      status: r.status,
      reason: r.reason,
      why: s.why,
      wallet: c.wallet,
      markets: c.markets.length === 0 ? "any" : c.markets,
      max_delay_s: c.maxDelayMs / 1_000,
      max_gap_pct: c.maxGapBps / 100,
      stop_pct: c.stopBps / 100,
      take_pct: c.takeBps === null ? null : c.takeBps / 100,
      max_hold_h: c.maxHoldMs === null ? null : c.maxHoldMs / 3_600_000,
      guardrails: c.policy,
      created_at: r.createdAt,
      ended_at: r.endedAt,
      last_at: s.at,
      starting: usd(s.account.starting),
      equity: usd(s.equity),
      pnl: usd(s.equity - s.account.starting),
      copied: s.copied,
      not_copied: s.passed,
      closed: s.copied - (p === null ? 0 : 1),
      wins: s.wins,
      open: p === null || s.held === null ? null : { symbol: p.symbol, side: p.side, size: size(p.size), entry: price(p.entry), stop: price(s.held.stop), take: s.held.take === null ? null : price(s.held.take), wallet_price: price(s.held.theirs), opened_at: s.held.openedAt },
    };
  }

  async list(userId: string): Promise<unknown> {
    const [mine, tokens] = await Promise.all([this.d.repo.list(userId), this.d.hunts.copies(userId)]);
    return { copies: [...mine.map((r) => this.view(r)), ...tokens.map((v) => ({ copy: v.id, venue: "pumpfun", name: v.name, label: v.label, status: v.status, reason: v.reason, why: v.why, wallet: v.hunt.follow?.wallet, equity_sol: v.equity_sol, pnl_sol: v.pnl_sol, closed: v.closed, wins: v.wins, created_at: v.created_at }))], note: LIMITS };
  }

  async get(userId: string, id: string): Promise<Result<unknown>> {
    if (id.startsWith("hunt_")) return this.d.hunts.get(userId, id);
    const r = await this.d.repo.get(userId, id);
    if (r === null) return missing();
    const { recent } = decodeCopy(r.stateJson);
    return ok({ ...this.view(r), trades: recent.map((t) => ({ symbol: t.symbol, side: t.side, entry: price(t.entry), exit: price(t.exit), pnl: usd(t.pnl), opened_at: t.openedAt, closed_at: t.closedAt, why: t.why })), note: `${LIMITS} get_strategy_log has every trade it did not copy, and why.` });
  }

  async stop(userId: string, id: string): Promise<Result<unknown>> {
    if (id.startsWith("hunt_")) return this.d.hunts.stop(userId, id);
    await this.d.repo.requestStop(userId, id, this.d.clock.now());
    const r = await this.d.repo.get(userId, id);
    if (r === null) return missing();
    if (r.status === "stopping") this.d.wake();
    return ok({ copy: id, status: r.status });
  }

  running = (): Promise<boolean> => this.d.repo.running();

  /** One pass over every copy that is due. One that throws does not hold up the others. */
  async tickDue(): Promise<void> {
    const rows = await this.d.repo.due(this.d.clock.now(), 40);
    for (let n = 0; n < rows.length; n += 5) await Promise.all(rows.slice(n, n + 5).map((r) => this.step(r).catch((e: unknown) => console.error(`copies: ${r.id}: ${e instanceof Error ? e.message : "failed"}`))));
  }

  private async step(row: CopyRow): Promise<void> {
    const rules = CopyRules.parse(JSON.parse(row.rulesJson));
    const state = decodeCopy(row.stateJson);
    const read = await this.d.phoenix.walletTrades(rules.wallet, state.seen).catch(() => null);
    const marks = await marksOf(this.d.data, this.d.clock, [...new Set([...(state.held === null ? [] : [state.held.symbol]), ...(read?.trades ?? []).map((t) => t.symbol)])].slice(0, 10));
    // The time after every read, so waiting for a slow one counts towards the delay (MN-WL-5).
    const now = this.d.clock.now();
    const s = follow(rules, ACCOUNT, state, { trades: read?.trades ?? null, missed: read?.missed ?? false, marks, stopping: row.status === "stopping", now });
    const done = await this.d.repo.write(row, { stateJson: encodeCopy(s.state), at: now, nextAt: now + (read === null ? RETRY_MS : STEP_MS), log: s.log, end: s.end });
    if (!done) return;
    for (const l of s.log.filter((x) => x.kind === "fill" || x.name === "stopped"))
      await this.d.notify.system(row.userId, { source: "system", severity: l.kind === "fill" ? "info" : "notable", title: `${row.name}: ${l.name}`.slice(0, 80), body: `Simulated. ${l.text}`.slice(0, 500), links: {} }).catch(() => undefined);
  }
}
