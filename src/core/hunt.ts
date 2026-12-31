import { z } from "zod";
import { FACTS, type TokenPosition, type TokenScript } from "./script/token.js";
import { LAUNCHPADS, LIVE_LAUNCHPAD, type Launchpad } from "../model/launchpads.js";

// Token hunts on pump.fun, SPEC.md "Pump.fun": filters, entry, exits and guardrails as data, and
// what to do next, decided from what is known now. Pure. SOL is bigint lamports throughout.

export const LAMPORTS = 1_000_000_000n;
/** The most a side costs beyond the swap: network and priority fees, and rent for a new token account when buying. */
export const BUY_COST = 3_000_000n;
export const SELL_COST = 1_000_000n;
/** Taken off every paper fill: a meme token moves while the trade lands. */
const SLIP_BPS = 100n;
/** No price for this long and a token is worth nothing (MN-PF-4). */
export const LOST_MS = 600_000;
/** The same token is left alone for this long after a trade or a refusal. */
const COOLDOWN_MS = 6 * 3_600_000;
const SKIP_MS = 300_000;
/** Longer gaps between steps are not trial time (MN-PF-6). */
export const MAX_GAP_MS = 300_000;
export const TRIAL_MS = 12 * 3_600_000;
export const TRIAL_TRADES = 10;
/** A live request to buy goes stale; one to sell stays. */
export const ASK_MS = 90_000;
/** A buy signed just in time can land after that: its request is kept this much longer, so what
 * was bought is always booked and watched (MN-PF-7). It holds its room meanwhile. */
export const LAND_MS = 180_000;
const DAY_MS = 86_400_000;

const pct = (min: number, max: number) => z.number().min(min).max(max);
const usd = z.number().min(0).max(1e10);
const SolAmount = z.number().min(0.01).max(1_000);

export const HuntInput = z
  .strictObject({
    name: z.string().trim().min(1).max(60),
    filters: z.strictObject({
      /** `curve`: still on its launchpad's bonding curve. `graduated`: moved to a pool. */
      stage: z.enum(["any", "curve", "graduated"]).default("any"),
      launchpads: z.array(z.enum(LAUNCHPADS)).min(1).max(LAUNCHPADS.length).refine((l) => new Set(l).size === l.length, "each launchpad once").default([LIVE_LAUNCHPAD]),
      min_age_min: z.number().int().min(0).max(1_000_000).default(5),
      max_age_min: z.number().int().min(1).max(1_000_000).default(1_440),
      min_liquidity_usd: usd.default(10_000),
      min_mcap_usd: usd.default(20_000),
      max_mcap_usd: usd.default(5_000_000),
      min_holders: z.number().int().min(0).max(1e7).default(150),
      min_traders_1h: z.number().int().min(0).max(1e7).default(50),
      min_volume_1h_usd: usd.default(10_000),
      max_dev_pct: pct(0, 100).default(5),
      max_top_holders_pct: pct(0, 100).default(30),
      /** Refuse tokens whose maker can still print more or freeze yours. */
      safe_rights: z.boolean().default(true),
    }),
    entry: z.strictObject({
      min_change_5m_pct: pct(-100, 10_000).default(5),
      max_change_5m_pct: pct(-100, 100_000).default(60),
      /** Buys as a share of all trades in the last five minutes. */
      min_buy_share_pct: pct(0, 100).default(55),
    }),
    exit: z.strictObject({
      stop_loss_pct: pct(3, 90).default(20),
      take_profit_pct: pct(3, 5_000).default(50),
      trailing_pct: pct(3, 90).nullable().default(15),
      max_hold_min: z.number().int().min(2).max(10_080).default(60),
    }),
    guardrails: z.strictObject({
      bankroll_sol: SolAmount.default(5),
      per_trade_sol: SolAmount.default(0.1),
      max_open: z.number().int().min(1).max(5).default(3),
      max_trades_per_day: z.number().int().min(1).max(200).default(40),
      max_losses_in_row: z.number().int().min(1).max(20).default(5),
      daily_loss_sol: SolAmount.default(0.5),
      total_loss_sol: SolAmount.default(1),
      /** What buying and selling straight back may cost, fees and price impact together. */
      max_round_trip_pct: pct(0.5, 30).default(6),
    }),
    /** Buy only what this wallet has just bought, on paper only (MN-WL-4). The filters still turn tokens away. */
    follow: z.strictObject({ wallet: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "a Solana address"), max_delay_s: z.number().int().min(10).max(600).default(60), max_gap_pct: pct(0.5, 50).default(10) }).optional(),
  })
  .refine((h) => h.filters.max_age_min > h.filters.min_age_min, { path: ["filters", "max_age_min"], message: "must be older than the youngest allowed" })
  .refine((h) => h.filters.max_mcap_usd > h.filters.min_mcap_usd, { path: ["filters", "max_mcap_usd"], message: "must be above the smallest allowed" })
  .refine((h) => h.entry.max_change_5m_pct > h.entry.min_change_5m_pct, { path: ["entry", "max_change_5m_pct"], message: "must be above the smallest move" })
  .refine((h) => h.guardrails.total_loss_sol <= h.guardrails.bankroll_sol, { path: ["guardrails", "total_loss_sol"], message: "cannot be more than the bankroll" })
  .refine((h) => h.guardrails.daily_loss_sol <= h.guardrails.total_loss_sol, { path: ["guardrails", "daily_loss_sol"], message: "cannot be more than the total loss limit" })
  .refine((h) => h.guardrails.per_trade_sol < h.guardrails.daily_loss_sol, { path: ["guardrails", "per_trade_sol"], message: "must be below the daily loss limit: one token can go to zero" });
/** `script`: the strategy file it came from. Then the file picks tokens and sets each trade's exits. */
export type Hunt = z.output<typeof HuntInput> & { readonly script?: TokenScript };

/** Whether these rules may ever trade for real (MN-PF-8). */
export const mayGoLive = (h: Hunt): boolean => h.follow === undefined && h.filters.launchpads.every((l) => l === LIVE_LAUNCHPAD);

export const lamports = (sol: number): bigint => BigInt(Math.round(sol * 1e9));

/** What the feed says about one token. Statistics are its own floats, used only to compare. */
export interface Token {
  readonly mint: string;
  readonly symbol: string;
  readonly launchpad: Launchpad;
  readonly icon: string | null;
  readonly createdAt: number;
  readonly graduated: boolean;
  readonly usd: number;
  readonly liquidity: number;
  readonly mcap: number;
  readonly holders: number;
  readonly traders1h: number;
  readonly volume1h: number;
  readonly volume5m: number;
  readonly change5m: number;
  readonly buyShare5m: number;
  /** Null: the feed does not say. A filter that needs it then refuses the token. */
  readonly devPct: number | null;
  readonly topPct: number | null;
  readonly safeRights: boolean;
}

export const FILTERS = ["file", "launchpad", "stage", "age", "liquidity", "mcap", "holders", "traders", "volume", "dev", "top_holders", "rights", "move", "buyers"] as const;
export type Filter = (typeof FILTERS)[number];

const FACT: Readonly<Record<(typeof FACTS)[number], (t: Token, now: number) => number>> = {
  age: (t, now) => (now - t.createdAt) / 60_000,
  price: (t) => t.usd,
  liquidity: (t) => t.liquidity,
  market_cap: (t) => t.mcap,
  holders: (t) => t.holders,
  traders_1h: (t) => t.traders1h,
  volume_1h: (t) => t.volume1h,
  volume_5m: (t) => t.volume5m,
  change_5m: (t) => t.change5m,
  buy_share: (t) => t.buyShare5m,
  dev_share: (t) => t.devPct ?? NaN,
  top_share: (t) => t.topPct ?? NaN,
  safe: (t) => (t.safeRights ? 1 : 0),
  graduated: (t) => (t.graduated ? 1 : 0),
};
/** What a file may ask about a token, in the file's order. */
export const factsOf = (t: Token, now: number): Float64Array => Float64Array.from(FACTS, (f) => FACT[f](t, now));

/** The first filter that refuses this token, or null when it matches. */
export function refusedBy(h: Hunt, t: Token, now: number): Filter | null {
  const f = h.filters;
  const age = (now - t.createdAt) / 60_000;
  const inside = (v: number, min: number, max: number): boolean => v >= min && v <= max;
  const within = (v: number | null, max: number): boolean => max >= 100 || (v !== null && v <= max);
  if (!f.launchpads.includes(t.launchpad)) return "launchpad";
  if (h.script !== undefined) return h.script.judge(factsOf(t, now), null).kind === "go" ? null : "file";
  if (f.stage !== "any" && t.graduated !== (f.stage === "graduated")) return "stage";
  if (!inside(age, f.min_age_min, f.max_age_min)) return "age";
  if (!(t.liquidity >= f.min_liquidity_usd)) return "liquidity";
  if (!inside(t.mcap, f.min_mcap_usd, f.max_mcap_usd)) return "mcap";
  if (!(t.holders >= f.min_holders)) return "holders";
  if (!(t.traders1h >= f.min_traders_1h)) return "traders";
  if (!(t.volume1h >= f.min_volume_1h_usd)) return "volume";
  if (!within(t.devPct, f.max_dev_pct)) return "dev";
  if (!within(t.topPct, f.max_top_holders_pct)) return "top_holders";
  if (f.safe_rights && !t.safeRights) return "rights";
  if (!inside(t.change5m, h.entry.min_change_5m_pct, h.entry.max_change_5m_pct)) return "move";
  if (!(t.buyShare5m >= h.entry.min_buy_share_pct)) return "buyers";
  return null;
}

const Big = z.string().regex(/^\d{1,30}$/).transform(BigInt);
const Signed = z.string().regex(/^-?\d{1,30}$/).transform(BigInt);
export const EXITS = ["stop", "target", "trailing", "time", "no_price", "loss_limit", "requested", "kept", "signal"] as const;
export type Exit = (typeof EXITS)[number];

/** The exits a file asked for with one purchase, and why it bought. Without one, the hunt's own exits hold. */
const PlanJson = z.object({ stopBps: z.number().int(), takeBps: z.number().int().nullable(), trailBps: z.number().int().nullable(), holdMin: z.number().int().nullable(), because: z.array(z.string()) });
export type TradePlan = z.output<typeof PlanJson>;

const HeldJson = z.object({
  mint: z.string(),
  symbol: z.string(),
  tokens: Big,
  /** Put into the token, and what it cost with fees. */
  size: Big,
  cost: Big,
  entryUsd: z.number().positive(),
  /** Price now and at its best, bps of the entry price. */
  markBps: z.number().int().min(0),
  peakBps: z.number().int().min(0),
  openedAt: z.number().int(),
  missingSince: z.number().int().nullable(),
  /** Nobody would buy it back since. A shown price does not clear this: only a sale does. */
  stuckSince: z.number().int().nullable(),
  plan: PlanJson.nullable().default(null),
});
export type Held = z.output<typeof HeldJson>;

/** A live trade waiting for the person's wallet. */
const AskJson = z.object({
  id: z.string(),
  kind: z.enum(["buy", "sell"]),
  mint: z.string(),
  symbol: z.string(),
  /** Lamports to spend, or raw tokens to sell. */
  amount: Big,
  usd: z.number(),
  exit: z.enum(EXITS).nullable(),
  at: z.number().int(),
  plan: PlanJson.nullable().default(null),
});
export type Ask = z.output<typeof AskJson>;

/** One token a wallet traded: what it held before and after, and the lamports it paid for them. */
export interface TokenTrade {
  readonly mint: string;
  readonly at: number;
  readonly before: bigint;
  readonly after: bigint;
  /** Null when more than one token changed hands: then no price can be told from it. */
  readonly paid: bigint | null;
}
const FollowJson = z.object({
  /** The newest of the wallet's transactions looked at. Null until the first look, which copies nothing. */
  newest: z.string().nullable(),
  /** Bought by the wallet a moment ago. */
  buys: z.array(z.object({ mint: z.string(), at: z.number().int(), paid: Big, got: Big })),
  /** Held here, and sold by the wallet. */
  sold: z.array(z.string()),
  blind: z.boolean(),
});

const StateJson = z.object({
  /** Copying a wallet. */
  follow: FollowJson.nullable().default(null),
  cash: Big,
  held: z.array(HeldJson),
  asks: z.array(AskJson),
  day: z.number().int(),
  dayStart: Big,
  tradesToday: z.number().int(),
  lossesInRow: z.number().int(),
  /** Tokens to leave alone, and until when. */
  skip: z.array(z.object({ mint: z.string(), until: z.number().int() })),
  ranMs: z.number().int(),
  lastAt: z.number().int(),
  closed: z.number().int(),
  wins: z.number().int(),
  net: Signed,
  why: z.string(),
  matched: z.number().int(),
  scanned: z.number().int(),
});
export type HuntState = z.output<typeof StateJson>;

export const encodeHunt = (s: HuntState): string => JSON.stringify(s, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
export const decodeHunt = (json: string): HuntState => StateJson.parse(JSON.parse(json));

const dayOf = (now: number): number => Math.floor(now / DAY_MS);
export const newHunt = (h: Hunt, now: number): HuntState => {
  const cash = lamports(h.guardrails.bankroll_sol);
  return { follow: h.follow === undefined ? null : { newest: null, buys: [], sold: [], blind: false }, cash, held: [], asks: [], day: dayOf(now), dayStart: cash, tradesToday: 0, lossesInRow: 0, skip: [], ranMs: 0, lastAt: now, closed: 0, wins: 0, net: 0n, why: "Looking for its first match.", matched: 0, scanned: 0 };
};

const less = (v: bigint): bigint => (v * (10_000n - SLIP_BPS)) / 10_000n;
const valueOf = (p: Held): bigint => p.stuckSince !== null ? 0n : (p.size * BigInt(p.markBps)) / 10_000n;
export const equityOf = (s: HuntState): bigint => s.cash + s.held.reduce((sum, p) => sum + valueOf(p), 0n);
export const lossLine = (h: Hunt): bigint => lamports(h.guardrails.bankroll_sol) - lamports(h.guardrails.total_loss_sol);

/** Brings the clock, the day and the marks up to now. `prices`: USD by mint; null when none came. */
export function observe(s: HuntState, prices: ReadonlyMap<string, number> | null, now: number): HuntState {
  const gap = now - s.lastAt;
  const priced = prices !== null;
  const held = s.held.map((p) => {
    const usd = prices?.get(p.mint);
    if (usd === undefined || !(usd > 0)) return { ...p, missingSince: p.missingSince ?? now };
    const markBps = Math.min(1_000_000_000, Math.floor((usd / p.entryUsd) * 10_000));
    return { ...p, markBps, peakBps: Math.max(p.peakBps, markBps), missingSince: null };
  });
  const moved: HuntState = { ...s, held, lastAt: Math.max(now, s.lastAt), ranMs: s.ranMs + (priced && gap > 0 && gap <= MAX_GAP_MS ? gap : 0), skip: s.skip.filter((k) => k.until > now), asks: s.asks.filter((a) => a.kind === "sell" || now - a.at < ASK_MS + LAND_MS) };
  return dayOf(now) === s.day ? moved : { ...moved, day: dayOf(now), dayStart: equityOf(moved), tradesToday: 0, lossesInRow: 0 };
}

/** Takes in what the wallet did since the last look. `read` is null when that could not be read. */
export function watched(h: Hunt, s: HuntState, read: { trades: readonly TokenTrade[]; missed: boolean; newest: string | null } | null, now: number): HuntState {
  const { follow: f } = s;
  if (h.follow === undefined || f === null) return s;
  if (read === null) return { ...s, follow: { ...f, blind: true, buys: [] } };
  const first = f.newest === null;
  let { buys } = f;
  // Which of its sales were missed cannot be known, so nothing it was in is held on to.
  const sold = new Set([...f.sold, ...(read.missed ? s.held.map((p) => p.mint) : [])]);
  if (!first)
    for (const t of read.trades) {
      if (t.after * 2n <= t.before) {
        buys = buys.filter((b) => b.mint !== t.mint);
        if (s.held.some((p) => p.mint === t.mint)) sold.add(t.mint);
      } else if (t.before === 0n && t.after > 0n && t.paid !== null && t.paid > 0n) buys = [...buys.filter((b) => b.mint !== t.mint), { mint: t.mint, at: t.at, paid: t.paid, got: t.after }];
    }
  return { ...s, follow: { newest: read.newest ?? f.newest ?? "", blind: false, buys: buys.slice(-20).filter((b) => inTime(h, b.at, now)), sold: [...sold] } };
}
const inTime = (h: Hunt, at: number, now: number): boolean => h.follow !== undefined && at <= now + 5_000 && now - at <= h.follow.max_delay_s * 1_000;
/** Whether paying `size` for `out` tokens now is still close enough to what the wallet paid, and soon enough after (MN-WL-5). */
export function mayCopy(h: Hunt, s: HuntState, mint: string, size: bigint, out: bigint, now: number): boolean {
  if (h.follow === undefined) return true;
  const b = s.follow?.buys.find((x) => x.mint === mint);
  if (b === undefined || !inTime(h, b.at, now)) return false;
  // Our price over theirs, as whole numbers: size / out against paid / got.
  const [ours, theirs] = [size * b.got, b.paid * less(out)];
  return (ours > theirs ? ours - theirs : theirs - ours) * 10_000n <= theirs * BigInt(Math.round(h.follow.max_gap_pct * 100));
}

/** Why no token may be bought now, or null. The cash test is MN-PF-1. */
export function blocked(h: Hunt, s: HuntState): string | null {
  const g = h.guardrails;
  const size = lamports(g.per_trade_sol) + BUY_COST;
  const asked = s.asks.filter((a) => a.kind === "buy");
  const free = s.cash - asked.reduce((sum, a) => sum + a.amount + BUY_COST, 0n);
  if (s.held.length + asked.length >= g.max_open) return "Every slot is in use.";
  if (s.tradesToday + asked.length >= g.max_trades_per_day) return "Trade limit reached for today.";
  if (s.lossesInRow >= g.max_losses_in_row) return "Paused until 00:00 UTC after losses in a row.";
  if (free - size < lossLine(h)) return "One more loss could pass the total limit.";
  if (free - size < s.dayStart - lamports(g.daily_loss_sol)) return "One more loss could pass today's limit.";
  return null;
}

const lost = (p: Held, now: number): boolean => now - Math.min(p.missingSince ?? now, p.stuckSince ?? now) >= LOST_MS;
export const stuck = (s: HuntState, mint: string, now: number): HuntState => ({ ...s, held: s.held.map((p) => (p.mint === mint ? { ...p, stuckSince: p.stuckSince ?? now } : p)) });

/** What a file would do with this token now, when it holds none: null for nothing. */
export function entryFor(h: Hunt, t: Token, now: number): { plan: TradePlan | null; score: number; size: bigint } | null {
  const size = lamports(h.guardrails.per_trade_sol);
  if (h.script === undefined) {
    if (refusedBy(h, t, now) !== null) return null;
    const { exit: x } = h;
    // A copy's own exits, written with it, so its log can say what it was for.
    const plan = h.follow === undefined ? null : { stopBps: Math.round(x.stop_loss_pct * 100), takeBps: Math.round(x.take_profit_pct * 100), trailBps: x.trailing_pct === null ? null : Math.round(x.trailing_pct * 100), holdMin: x.max_hold_min, because: ["wallet"] };
    return { plan, score: t.volume5m, size };
  }
  if (!h.filters.launchpads.includes(t.launchpad)) return null;
  const act = h.script.judge(factsOf(t, now), null);
  if (act.kind !== "go") return null;
  const { stopBps, takeBps, trailBps, holdBars, sizePct, score, because } = act.ask;
  // A share of per_trade, so it can only be smaller (MN-PF-9), but never so small that fees are most of it.
  return { plan: { stopBps, takeBps, trailBps, holdMin: holdBars, because: [...because] }, score, size: smaller(size, (size * BigInt(Math.min(100, sizePct))) / 100n) };
}
const SMALLEST = 10_000_000n;
const smaller = (full: bigint, part: bigint): bigint => (part >= SMALLEST ? part : full < SMALLEST ? full : SMALLEST);
const positionOf = (p: Held, now: number): TokenPosition => ({ profit: p.markBps / 100 - 100, peak: p.peakBps / 100 - 100, minutes: (now - p.openedAt) / 60_000 });

function exitOf(h: Hunt, p: Held, t: Token | undefined, now: number): Exit | null {
  const { exit } = h;
  const plan = p.plan ?? { stopBps: exit.stop_loss_pct * 100, takeBps: exit.take_profit_pct * 100, trailBps: exit.trailing_pct === null ? null : exit.trailing_pct * 100, holdMin: exit.max_hold_min };
  if (lost(p, now)) return "no_price";
  if (p.missingSince !== null) return null;
  if (p.markBps <= 10_000 - plan.stopBps) return "stop";
  if (plan.takeBps !== null && p.markBps >= 10_000 + plan.takeBps) return "target";
  // Only once it is ahead: below the entry price the stop is the rule.
  if (plan.trailBps !== null && p.peakBps > 10_000 && p.markBps > 10_000 && p.markBps * 10_000 <= p.peakBps * (10_000 - plan.trailBps)) return "trailing";
  if (plan.holdMin !== null && now - p.openedAt >= plan.holdMin * 60_000) return "time";
  // The file is asked last: nothing it says can hold on past a stop.
  if (h.script !== undefined && t !== undefined && h.script.judge(factsOf(t, now), positionOf(p, now)).kind === "flat") return "signal";
  return null;
}

export type Next = { kind: "sell"; held: Held; exit: Exit } | { kind: "buy"; token: Token; size: bigint; plan: TradePlan | null } | { kind: "end"; outcome: "stopped" | "loss_limit" } | { kind: "wait"; why: string };

/** One thing to do now. Sells come first; asked again after each until it says wait. `facts`: the latest on the tokens held. */
export function next(h: Hunt, s: HuntState, tokens: readonly Token[], stopping: boolean, now: number, facts: ReadonlyMap<string, Token> = new Map()): Next {
  const free = s.held.filter((p) => !s.asks.some((a) => a.mint === p.mint));
  const over = equityOf(s) <= lossLine(h);
  if (stopping || over) {
    const p = free.find((q) => q.missingSince === null || lost(q, now));
    if (p !== undefined) return { kind: "sell", held: p, exit: lost(p, now) ? "no_price" : stopping ? "requested" : "loss_limit" };
    // A purchase signed a moment ago may still land: end only once that can no longer happen (MN-PF-7).
    if (s.asks.some((a) => a.kind === "buy")) return { kind: "wait", why: "Waiting in case the last purchase was signed." };
    return s.held.length === 0 ? { kind: "end", outcome: stopping ? "stopped" : "loss_limit" } : { kind: "wait", why: "Closing what is open." };
  }
  for (const p of free) {
    const exit = exitOf(h, p, facts.get(p.mint), now) ?? (p.missingSince === null && s.follow?.sold.includes(p.mint) === true ? "signal" : null);
    if (exit !== null) return { kind: "sell", held: p, exit };
  }
  const block = blocked(h, s);
  if (block !== null) return { kind: "wait", why: block };
  const known = new Set([...s.skip.map((k) => k.mint), ...s.held.map((p) => p.mint), ...s.asks.map((a) => a.mint)]);
  let best: { token: Token; entry: NonNullable<ReturnType<typeof entryFor>> } | null = null;
  const fresh = h.follow === undefined ? null : new Set((s.follow?.buys ?? []).filter((b) => inTime(h, b.at, now)).map((b) => b.mint));
  for (const token of tokens) {
    const entry = (fresh === null || fresh.has(token.mint)) && token.usd > 0 && !known.has(token.mint) ? entryFor(h, token, now) : null;
    // The highest score; between equals, what trades most.
    if (entry !== null && (best === null || entry.score > best.entry.score || (entry.score === best.entry.score && token.volume5m > best.token.volume5m))) best = { token, entry };
  }
  return best === null ? { kind: "wait", why: h.follow === undefined ? "No token matches right now." : s.follow?.blind === true ? "The wallet's trades cannot be read now. Trying again." : "Waiting for the wallet to buy." } : { kind: "buy", token: best.token, size: best.entry.size, plan: best.entry.plan };
}

const leave = (s: HuntState, mint: string, until: number): HuntState["skip"] => [...s.skip.filter((k) => k.mint !== mint), { mint, until }].slice(-200);
export const skipped = (s: HuntState, mint: string, now: number): HuntState => ({ ...s, skip: leave(s, mint, now + SKIP_MS) });
const answered = (s: HuntState, id: string | null): HuntState["asks"] => s.asks.filter((a) => a.id !== id);

/** Can it be sold back for little enough? `back` is what selling `out` at once would return. */
export const roundTripBps = (size: bigint, back: bigint): number => (back >= size ? 0 : Number(((size - back) * 10_000n) / size));

export interface Closed {
  readonly mint: string;
  readonly symbol: string;
  readonly cost: bigint;
  readonly proceeds: bigint;
  readonly openedAt: number;
  readonly closedAt: number;
  readonly exit: Exit;
}

function enter(s: HuntState, t: { mint: string; symbol: string; usd: number }, plan: TradePlan | null, size: bigint, cost: bigint, tokens: bigint, askId: string | null, now: number): HuntState {
  const held: Held = { mint: t.mint, symbol: t.symbol, tokens, size, cost, entryUsd: t.usd, markBps: 10_000, peakBps: 10_000, openedAt: now, missingSince: null, stuckSince: null, plan };
  return { ...s, cash: s.cash > cost ? s.cash - cost : 0n, held: [...s.held, held], asks: answered(s, askId), tradesToday: s.tradesToday + 1, skip: leave(s, t.mint, now + COOLDOWN_MS) };
}
function leaveWith(s: HuntState, p: Held, proceeds: bigint, exit: Exit, askId: string | null, now: number): { state: HuntState; closed: Closed } {
  const won = proceeds > p.cost;
  const state: HuntState = { ...s, follow: s.follow === null ? null : { ...s.follow, sold: s.follow.sold.filter((m) => m !== p.mint) }, cash: s.cash + proceeds, held: s.held.filter((q) => q.mint !== p.mint), asks: answered(s, askId), closed: s.closed + 1, wins: s.wins + (won ? 1 : 0), lossesInRow: won ? 0 : s.lossesInRow + 1, net: s.net + proceeds - p.cost, skip: leave(s, p.mint, now + COOLDOWN_MS) };
  return { state, closed: { mint: p.mint, symbol: p.symbol, cost: p.cost, proceeds, openedAt: p.openedAt, closedAt: now, exit } };
}

/** Paper fills: the quote, less slippage and the network's cost. A sale never pays less than nothing. */
export const paperBuy = (s: HuntState, t: Token, size: bigint, out: bigint, now: number, plan: TradePlan | null = null): HuntState => enter(s, t, plan, size, size + BUY_COST, less(out), null, now);
export function paperSell(s: HuntState, p: Held, out: bigint, exit: Exit, now: number): { state: HuntState; closed: Closed } {
  const got = less(out) - SELL_COST;
  return leaveWith(s, p, got > 0n ? got : 0n, exit, null, now);
}

/** Live: ask the person, then book what the chain says happened. */
export const ask = (s: HuntState, a: Ask): HuntState => ({ ...s, asks: [...s.asks, a] });
/** A refused buy is dropped. A refused sale leaves the token in the wallet and counts it as lost. */
export function declined(s: HuntState, a: Ask, now: number): { state: HuntState; closed: Closed | null } {
  const p = a.kind === "sell" ? s.held.find((q) => q.mint === a.mint) : undefined;
  return p === undefined ? { state: { ...s, asks: answered(s, a.id), skip: leave(s, a.mint, now + COOLDOWN_MS) }, closed: null } : leaveWith(s, p, 0n, "kept", a.id, now);
}
export function chainFill(s: HuntState, a: Ask, moved: { lamports: bigint; tokens: bigint }, now: number): { state: HuntState; closed: Closed | null } | null {
  if (a.kind === "buy") return moved.lamports >= 0n || moved.tokens <= 0n ? null : { state: enter(s, a, a.plan, a.amount, -moved.lamports, moved.tokens, a.id, now), closed: null };
  const p = s.held.find((q) => q.mint === a.mint);
  if (p === undefined || moved.tokens >= 0n) return null;
  return leaveWith(s, p, moved.lamports > 0n ? moved.lamports : 0n, a.exit ?? "requested", a.id, now);
}

/** What a trial still needs. Empty: passed. */
export function trialNeeds(s: HuntState): ("time" | "trades" | "profit")[] {
  const out: ("time" | "trades" | "profit")[] = [];
  if (s.ranMs < TRIAL_MS) out.push("time");
  if (s.closed < TRIAL_TRADES) out.push("trades");
  if (s.net <= 0n) out.push("profit");
  return out;
}
