import { pickPools, type Candidate } from "../core/pool-picker.js";
import type { TapeFrame } from "../core/tape.js";
import { confirmedChannel, PoolDetails, PoolTrades, TopPools, tokenOf } from "../model/coingecko.js";
import { Bps, PoolId } from "../model/units.js";
import type { Clock } from "../platform/clock.js";
import type { RecordingRepository } from "../repository/recording.js";
import { CHANNELS, planSockets } from "./credits.js";
import { finaliseTape, type BlobStore, type FinaliseResult } from "./finalise.js";
import { Recorder, type RecorderPool, type RestTrade } from "./recorder.js";
import type { Sha256 } from "../model/solana-pda.js";
import { pumpswapFeeBps } from "./pumpswap.js";
import { restSwapIndex } from "./trade-key.js";
import { decimalFraction } from "./units.js";

// One live recording: the sockets, the one-second clock, REST anchors and backfill around a
// Recorder. The Durable Object owns the real WebSocket, fetch and alarm and passes them in as
// ports, so the fake stream drives this same code in tests (checklist section 5).
//
// - Sockets: pools split so none has more than 100 per channel (MN-TR-7). Each subscribes to
//   the three channels and sets its pools once a channel is confirmed.
// - A socket that closes, fails to open or goes silent for 20 s is down: it reconnects with
//   exponential backoff, and on reconnect its pools are backfilled from REST (MN-TR-6).
// - Every second closes one tick. A second in which any socket was down is a gap. Seconds the
//   clock missed (a late alarm, or a restart that lost the in-memory state) are gaps too, with
//   their own reason: nothing is claimed about time the recorder did not watch.
// - Anchors every 30 s; the credit budget is checked every 60 s and dropped pools are unset.

export interface StreamConnection {
  send(text: string): void;
  close(): void;
}

export interface StreamHandlers {
  message(text: string): void;
  closed(): void;
}

export interface StreamPort {
  /** Opens one socket to the stream. Rejects when it cannot. */
  open(handlers: StreamHandlers): Promise<StreamConnection>;
}

export interface RestPort {
  /** GET on the CoinGecko Pro API, path from /onchain. Parsed JSON; rejects on a failed call. */
  get(path: string): Promise<unknown>;
}

export interface SessionConfig {
  readonly tapeId: string;
  readonly name: string;
  readonly pools: readonly RecorderPool[];
  /** Tick 0 starts here (UTC ms). */
  readonly startedAt: number;
  readonly monthlyBudgetTenths: bigint;
  /**
   * Where trades come from. "stream" (the default) needs a paid plan's WebSocket; "poll" asks
   * REST for each pool's recent trades every POLL_EVERY_TICKS, which a free Demo key allows.
   */
  readonly source?: "stream" | "poll";
}

export interface SessionDeps {
  readonly config: SessionConfig;
  readonly repo: RecordingRepository;
  readonly stream: StreamPort;
  readonly rest: RestPort;
  readonly blobs: BlobStore;
  readonly clock: Clock;
  /** Each new frame with its recent history: live watches read it (WatchService.onTick). */
  readonly live: (tapeId: string, frames: readonly TapeFrame[], index: number) => Promise<void>;
  readonly log: (message: string) => void;
}

export const ANCHOR_EVERY_TICKS = 30;
export const BUDGET_EVERY_TICKS = 60;
export const SILENCE_MS = 20_000;
export const BACKOFF_MIN_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
/** Frames kept in memory for live watches. */
export const HISTORY = 900;
/** Alarms fire this long after a second ends, so a slightly early alarm still closes it. */
export const ALARM_OFFSET_MS = 50;
/** Polling: trades every 15 s and anchors every 60 s, so 3 pools use 15 of the Demo plan's 30 calls a minute. */
export const POLL_EVERY_TICKS = 15;
export const POLL_ANCHOR_EVERY_TICKS = 60;
export const POLL_MAX_POOLS = 3;
/** REST returns at most this many trades; a full page that does not reach the last poll may have missed some. */
export const TRADES_PAGE = 300;
/** Trade keys are remembered this long after the newest trade seen, so a trade is never counted twice. */
export const POLL_SEEN_MS = 600_000;

export const backoffMs = (attempt: number): number => Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.min(16, Math.max(0, attempt - 1)));

export const subscribeFrame = (channel: string): string => JSON.stringify({ command: "subscribe", identifier: JSON.stringify({ channel }) });

export function poolsFrame(channel: string, pools: readonly RecorderPool[], action: "set_pools" | "unset_pools"): string {
  const ids = pools.map((p) => `${p.network}:${p.pool}`);
  const data = channel === "OnchainOHLCV" ? { "network_id:pool_addresses": ids, action, interval: "1s", token: "base" } : { "network_id:pool_addresses": ids, action };
  return JSON.stringify({ command: "message", identifier: JSON.stringify({ channel }), data: JSON.stringify(data) });
}

interface Sock {
  readonly pools: readonly PoolId[];
  conn: StreamConnection | null;
  /** Bumped on every open and close, so events from an old connection are ignored. */
  generation: number;
  opening: boolean;
  attempt: number;
  retryAt: number;
  lastMessageAt: number;
  /** Set while down; its pools are backfilled once it is back. */
  downSince: number | null;
}

export interface SessionStatus {
  tapeId: string;
  lastTick: number;
  pools: PoolId[];
  sockets: { pools: number; up: boolean; attempt: number }[];
  rejected: number;
  trades: number;
  restFailures: number;
}

export class RecorderSession {
  private readonly recorder: Recorder;
  private readonly sockets: Sock[];
  private readonly byPool: Map<PoolId, RecorderPool>;
  private readonly history: TapeFrame[] = [];
  private last: number;
  /** Reason for the seconds between `last` and the next tick the clock closes, if they were missed. */
  private missedReason: string;
  private downThisSecond = false;
  private lastAnchorTick: number | null = null;
  private lastBudgetTick: number;
  private anchoring = false;
  private work: Promise<void> = Promise.resolve();
  private stopped = false;
  private restFailures = 0;
  private readonly polling: boolean;
  /** Set when a poll leaves the open second unwatched: the reason its gap gives. */
  private blindReason: string | null = null;
  private lastPollTick: number;
  private pollQueued = false;
  /** Per pool: the newest trade time seen, and the keys of trades seen since that time minus POLL_SEEN_MS. */
  private readonly seen = new Map<PoolId, { newest: number; keys: Map<string, number> }>();

  private constructor(
    private readonly d: SessionDeps,
    lastTick: number,
    resumed: boolean,
  ) {
    const c = d.config;
    this.byPool = new Map(c.pools.map((p) => [p.pool, p]));
    this.recorder = new Recorder({ tapeId: c.tapeId, pools: c.pools, repo: d.repo, clock: d.clock, monthlyBudgetTenths: c.monthlyBudgetTenths, onFrame: () => Promise.resolve() });
    this.polling = c.source === "poll";
    this.lastPollTick = lastTick;
    this.sockets = (this.polling ? [] : planSockets(c.pools.map((p) => p.pool))).map((s) => ({ pools: s.pools, conn: null, generation: 0, opening: false, attempt: 0, retryAt: 0, lastMessageAt: 0, downSince: null }));
    this.last = lastTick;
    this.lastBudgetTick = lastTick;
    this.missedReason = resumed ? "recorder restarted" : "recorder late";
  }

  /** Starts a new tape, or resumes one this object was recording before a restart. */
  static async begin(d: SessionDeps): Promise<RecorderSession | "done"> {
    const c = d.config;
    const tape = await d.repo.tape(c.tapeId);
    if (tape?.status === "done") return "done";
    let last = -1;
    if (tape === null) {
      const names = c.pools.flatMap((p) => (p.name === undefined ? [] : [{ tapeId: c.tapeId, poolAddress: p.pool, baseSymbol: p.name.base, quoteSymbol: p.name.quote, dex: p.name.dex }]));
      await d.repo.start({ id: c.tapeId, name: c.name, poolAddresses: c.pools.map((p) => p.pool), tickSeconds: 1, startedAt: c.startedAt, endedAt: null, status: "recording", r2Key: null }, names);
    } else {
      const frame = await d.repo.lastFrame(c.tapeId);
      const gaps = await d.repo.gaps(c.tapeId);
      last = Math.max(frame?.tick ?? -1, ...gaps.map((g) => g.toTick));
    }
    const s = new RecorderSession(d, last, tape !== null);
    await s.connectDue();
    // Anchor straight away: no frame can be built before the first anchor.
    s.lastAnchorTick = Math.max(0, last);
    s.background(() => s.anchorAll());
    if (s.polling) s.poll();
    return s;
  }

  /** Tick `n` covers [startedAt + n s, startedAt + (n+1) s). */
  private currentTick(): number {
    return Math.floor((this.d.clock.now() - this.d.config.startedAt) / 1000);
  }

  /** When the alarm should next fire: just after the open second ends. */
  nextAlarmAt(): number {
    return this.d.config.startedAt + (Math.max(this.last, this.currentTick() - 1) + 2) * 1000 + ALARM_OFFSET_MS;
  }

  /** Closes every second that has ended since the last call. Called by the alarm. */
  async tick(): Promise<void> {
    if (this.stopped) return;
    const now = this.d.clock.now();
    for (const s of this.sockets) {
      if (s.conn !== null && now - s.lastMessageAt > SILENCE_MS) {
        this.d.log(`stream socket silent for ${String(SILENCE_MS / 1000)} s; reconnecting`);
        const conn = s.conn;
        this.markDown(s);
        conn.close();
      }
    }
    await this.connectDue();

    const target = this.currentTick() - 1;
    for (let t = this.last + 1; t <= target; t += 1) {
      if (t < target) {
        await this.recorder.skipSecond(t, this.missedReason);
        this.last = t;
        continue;
      }
      const blind = this.blindReason;
      const connected = !this.downThisSecond && blind === null && this.sockets.every((s) => s.conn !== null);
      const frame = await this.recorder.onSecond(t, connected, blind ?? "stream disconnected");
      // A poll that went blind while this second was being written marks the next one.
      if (this.blindReason === blind) this.blindReason = null;
      this.last = t;
      if (frame !== null) await this.publish(frame);
    }
    if (target >= 0) this.missedReason = "recorder late";
    this.downThisSecond = this.sockets.some((s) => s.conn === null);

    if (this.polling && this.last - this.lastPollTick >= POLL_EVERY_TICKS) {
      this.lastPollTick = this.last;
      this.poll();
    }
    const anchorEvery = this.polling ? POLL_ANCHOR_EVERY_TICKS : ANCHOR_EVERY_TICKS;
    if (this.lastAnchorTick === null || this.last - this.lastAnchorTick >= anchorEvery) {
      this.lastAnchorTick = Math.max(0, this.last);
      this.background(() => this.anchorAll());
    }
    if (this.last - this.lastBudgetTick >= BUDGET_EVERY_TICKS) {
      this.lastBudgetTick = this.last;
      this.enforceBudget();
    }
    for (const s of this.sockets) {
      if (s.conn !== null && s.downSince !== null) {
        s.downSince = null;
        const pools = this.active(s);
        this.background(() => this.backfill(pools));
      }
    }
  }

  private async publish(frame: TapeFrame): Promise<void> {
    this.history.push(frame);
    if (this.history.length > HISTORY) this.history.splice(0, this.history.length - HISTORY);
    try {
      await this.d.live(this.d.config.tapeId, this.history, this.history.length - 1);
    } catch (e) {
      this.d.log(`live frame handler failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Background REST work runs one task at a time, after the current one. */
  private background(task: () => Promise<void>): void {
    this.work = this.work.then(task).catch((e: unknown) => {
      this.restFailures += 1;
      this.d.log(`recorder REST work failed: ${e instanceof Error ? e.message : String(e)}`);
    });
  }

  /** Resolves when the queued REST work is done (tests and stop). */
  idle(): Promise<void> {
    return this.work;
  }

  private active(s: Sock): RecorderPool[] {
    const live = new Set(this.recorder.activePools());
    return s.pools.filter((p) => live.has(p)).flatMap((p) => this.byPool.get(p) ?? []);
  }

  private markDown(s: Sock): void {
    s.conn = null;
    s.generation += 1;
    s.downSince ??= this.d.clock.now();
    s.attempt += 1;
    s.retryAt = this.d.clock.now() + backoffMs(s.attempt);
    this.downThisSecond = true;
  }

  private async connectDue(): Promise<void> {
    for (const s of this.sockets) {
      if (this.stopped || s.conn !== null || s.opening || this.d.clock.now() < s.retryAt) continue;
      s.opening = true;
      s.generation += 1;
      const gen = s.generation;
      try {
        const conn = await this.d.stream.open({
          message: (text) => this.onText(s, gen, text),
          closed: () => {
            if (s.generation !== gen) return;
            if (s.conn !== null) this.markDown(s);
            // Closed before open() returned: the next lines see a new generation.
            else s.generation += 1;
          },
        });
        if (s.generation !== gen || this.stopped) {
          conn.close();
          if (!this.stopped) this.failedOpen(s);
          continue;
        }
        s.conn = conn;
        s.attempt = 0;
        s.lastMessageAt = this.d.clock.now();
        for (const ch of CHANNELS) conn.send(subscribeFrame(ch));
      } catch (e) {
        this.d.log(`stream connect failed: ${e instanceof Error ? e.message : String(e)}`);
        this.failedOpen(s);
      } finally {
        s.opening = false;
      }
    }
  }

  private failedOpen(s: Sock): void {
    s.downSince ??= this.d.clock.now();
    s.attempt += 1;
    s.retryAt = this.d.clock.now() + backoffMs(s.attempt);
    this.downThisSecond = true;
  }

  private onText(s: Sock, gen: number, text: string): void {
    if (s.generation !== gen || s.conn === null) return;
    s.lastMessageAt = this.d.clock.now();
    const channel = confirmedChannel(text);
    if (channel !== null) {
      const pools = this.active(s);
      if (pools.length > 0) s.conn.send(poolsFrame(channel, pools, "set_pools"));
      return;
    }
    this.recorder.onMessage(text);
  }

  private async anchorAll(): Promise<void> {
    if (this.anchoring) return;
    this.anchoring = true;
    try {
      for (const p of this.recorder.activePools()) {
        const pool = this.byPool.get(p);
        if (pool === undefined || this.stopped) continue;
        const parsed = PoolDetails.safeParse(await this.restGet(`/onchain/networks/${pool.network}/pools/${pool.pool}?include_composition=true`));
        if (!parsed.success) {
          this.restFailures += 1;
          continue;
        }
        const drift = this.recorder.onAnchor(p, parsed.data, this.polling);
        if (drift !== null && drift > 50) this.d.log(`pool ${p} drifted ${String(drift)} bps from its anchor`);
      }
    } finally {
      this.anchoring = false;
    }
  }

  /** Queues one round of trade polls, unless one is already waiting or running. */
  private poll(): void {
    if (this.pollQueued) return;
    this.pollQueued = true;
    this.background(async () => {
      try {
        await this.pollAll();
      } finally {
        this.pollQueued = false;
      }
    });
  }

  /** The open second becomes a gap: trades may be missing from it. */
  private blind(reason: string): void {
    this.blindReason ??= reason;
  }

  private async pollAll(): Promise<void> {
    for (const p of this.recorder.activePools()) {
      const pool = this.byPool.get(p);
      if (pool === undefined || this.stopped) continue;
      const parsed = PoolTrades.safeParse(await this.restGet(`/onchain/networks/${pool.network}/pools/${pool.pool}/trades`));
      if (!parsed.success) {
        this.restFailures += 1;
        this.blind("trade poll failed");
        continue;
      }
      const c = this.d.config;
      const all = restTrades(parsed.data, c.startedAt, this.d.clock.now() + 1);
      const state = this.seen.get(p) ?? { newest: c.startedAt, keys: new Map<string, number>() };
      this.seen.set(p, state);
      const oldest = Math.min(...parsed.data.data.map((t) => Date.parse(t.attributes.block_timestamp)));
      if (parsed.data.data.length >= TRADES_PAGE && oldest > state.newest) this.blind("trade poll may have missed trades");
      const floor = state.newest - POLL_SEEN_MS;
      const fresh = all.filter((t) => {
        const key = `${t.txHash}|${String(restSwapIndex(t.side, t.baseAmount, t.quoteAmount))}`;
        if (t.ts < floor || state.keys.has(key)) return false;
        state.keys.set(key, t.ts);
        return true;
      });
      for (const t of all) state.newest = Math.max(state.newest, t.ts);
      for (const [k, ts] of state.keys) if (ts < state.newest - POLL_SEEN_MS) state.keys.delete(k);
      this.recorder.onPolledTrades(p, fresh);
    }
  }

  private async restGet(path: string): Promise<unknown> {
    try {
      return await this.d.rest.get(path);
    } catch (e) {
      this.d.log(`REST ${path.split("?")[0] ?? path} failed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  /** `final` is the backfill at stop; background ones give up once the session is stopped. */
  private async backfill(pools: readonly RecorderPool[], final = false): Promise<void> {
    for (const pool of pools) {
      if (this.stopped && !final) return;
      const parsed = PoolTrades.safeParse(await this.restGet(`/onchain/networks/${pool.network}/pools/${pool.pool}/trades`));
      if (!parsed.success) {
        this.restFailures += 1;
        continue;
      }
      const c = this.d.config;
      await this.recorder.onBackfill(pool.pool, restTrades(parsed.data, c.startedAt, c.startedAt + (this.last + 1) * 1000));
    }
  }

  private enforceBudget(): void {
    const plan = this.recorder.checkBudget();
    if (plan.drop.length === 0) return;
    this.d.log(`credit budget: dropping ${plan.drop.join(", ")}`);
    const dropped = new Set<PoolId>(plan.drop);
    for (const s of this.sockets) {
      const gone = s.pools.filter((p) => dropped.has(p)).flatMap((p) => this.byPool.get(p) ?? []);
      if (s.conn === null || gone.length === 0) continue;
      for (const ch of CHANNELS) s.conn.send(poolsFrame(ch, gone, "unset_pools"));
    }
  }

  /** Stops the sockets and writes the tape to R2 (the finaliser). */
  async stop(): Promise<FinaliseResult> {
    this.stopped = true;
    for (const s of this.sockets) {
      const conn = s.conn;
      s.conn = null;
      s.generation += 1;
      conn?.close();
    }
    await this.work;
    // One last backfill per pool catches trades the stream dropped while it looked connected;
    // the shared key keeps the ones already stored as they were (MN-TR-5).
    await this.backfill(this.recorder.activePools().flatMap((p) => this.byPool.get(p) ?? []), true);
    await this.recorder.finish();
    return finaliseTape(this.d.repo, this.d.blobs, this.d.clock, this.d.config.tapeId);
  }

  status(): SessionStatus {
    return {
      tapeId: this.d.config.tapeId,
      lastTick: this.last,
      pools: this.recorder.activePools(),
      sockets: this.sockets.map((s) => ({ pools: s.pools.length, up: s.conn !== null, attempt: s.attempt })),
      rejected: this.recorder.stats.rejected,
      trades: this.recorder.stats.trades,
      restFailures: this.restFailures,
    };
  }
}

/** REST trades to the recorder's shape. On a buy the pool gives base; on a sell it takes it. */
/** Only trades in [since, until): REST returns a day, the tape covers its own seconds. */
export function restTrades(t: PoolTrades, since: number, until: number): RestTrade[] {
  const out: RestTrade[] = [];
  for (const { attributes: a } of t.data) {
    const ts = Date.parse(a.block_timestamp);
    if (!Number.isFinite(ts) || ts < since || ts >= until) continue;
    const buy = a.kind === "buy";
    out.push({
      txHash: a.tx_hash,
      side: a.kind,
      baseAmount: buy ? a.to_token_amount : a.from_token_amount,
      quoteAmount: buy ? a.from_token_amount : a.to_token_amount,
      priceUsd: buy ? a.price_to_in_usd : a.price_from_in_usd,
      ts,
    });
  }
  return out;
}

const wholeOf = (text: string | null): number => {
  const f = text === null ? null : decimalFraction(text);
  return f === null ? 0 : Number(f.num / f.den);
};

/** Fee in bps from a percentage string ("0.25" -> 25); null unless it is a whole number of bps. */
const feeBpsOf = (pct: string | null | undefined): number | null => {
  if (pct === null || pct === undefined) return null;
  const f = decimalFraction(pct);
  if (f === null || (f.num * 100n) % f.den !== 0n) return null;
  return Number((f.num * 100n) / f.den);
};

/** Candidates from one page of "Top Pools by Network" (include=base_token,quote_token). */
export function candidatesOf(page: TopPools): Candidate[] {
  const out: Candidate[] = [];
  for (const p of page.data) {
    const base = tokenOf(page.included, p.relationships.base_token.data.id);
    const quote = tokenOf(page.included, p.relationships.quote_token.data.id);
    if (base === null || quote === null) continue;
    const a = p.attributes;
    out.push({
      address: a.address,
      dex: p.relationships.dex.data.id,
      baseSymbol: base.symbol,
      quoteSymbol: quote.symbol,
      baseMint: base.address,
      quoteMint: quote.address,
      baseDecimals: base.decimals,
      quoteDecimals: quote.decimals,
      reserveUsd: wholeOf(a.reserve_in_usd),
      trades24h: a.transactions.h24.buys + a.transactions.h24.sells,
      feeBps: feeBpsOf(a.pool_fee_percentage),
    });
  }
  return out;
}

export const TOP_POOL_PAGES = 3;

/**
 * A PumpSwap pool reported with no fee gets the fee pump.fun's schedule gives it (see
 * pumpswap.ts); every other candidate is kept as it is.
 */
async function withPumpswapFee(c: Candidate, page: TopPools, sha256: Sha256): Promise<Candidate> {
  if (c.dex !== "pumpswap" || c.feeBps !== null) return c;
  const a = page.data.find((p) => p.attributes.address === c.address)?.attributes;
  const fdv = a?.fdv_usd === null || a?.fdv_usd === undefined ? null : decimalFraction(a.fdv_usd);
  const quotePrice = a === undefined ? null : decimalFraction(a.quote_token_price_usd);
  const marketCap = fdv === null || quotePrice === null || quotePrice.num === 0n ? null : { num: fdv.num * quotePrice.den, den: fdv.den * quotePrice.num };
  return { ...c, feeBps: await pumpswapFeeBps({ address: c.address, baseMint: c.baseMint, quoteMint: c.quoteMint, marketCap }, sha256) };
}

/** Picks a tape's pools from CoinGecko's top Solana pools. */
export async function choosePools(rest: RestPort, monthlyBudgetTenths: bigint, sha256: Sha256): Promise<{ pools: RecorderPool[]; short: boolean } | { error: string }> {
  const candidates: Candidate[] = [];
  for (let page = 1; page <= TOP_POOL_PAGES; page += 1) {
    const parsed = TopPools.safeParse(await rest.get(`/onchain/networks/solana/pools?include=base_token,quote_token&page=${String(page)}`));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { error: `top pools page ${String(page)} did not parse${issue === undefined ? "" : `: ${issue.path.join(".")} ${issue.message}`}` };
    }
    for (const c of candidatesOf(parsed.data)) candidates.push(await withPumpswapFee(c, parsed.data, sha256));
  }
  const picked = pickPools(candidates, monthlyBudgetTenths);
  if (picked.kind === "no_sol_pool") return { error: "no SOL-quoted constant-product pool fits the budget" };
  const pools: RecorderPool[] = [];
  for (const p of picked.pools) {
    const pool = PoolId.safeParse(p.address);
    const fee = Bps.safeParse(p.feeBps);
    if (pool.success && fee.success) pools.push({ pool: pool.data, network: "solana", baseDecimals: p.baseDecimals, quoteDecimals: p.quoteDecimals, feeBps: fee.data, quoteIsSol: p.quoteIsSol, name: p.name ?? undefined });
  }
  return { pools, short: picked.short };
}
