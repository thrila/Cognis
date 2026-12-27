import type { AccountView, Candle, Market, ProgramRules, VenueAccount, VenueOrder } from "../src/model/venue.js";
import { VenueError, type OrderResult, type Venue, type VenueKey } from "../src/platform/garuda.js";
import { openPaper, paperClose, paperOpen, rollDay, viewPaper, type PaperAccount } from "../src/core/paper.js";
import type { Clock } from "../src/platform/clock.js";

// A Garuda that keeps its own books, for tests. It counts every order it receives by
// idempotency key, so a test can say an order was never sent twice.

const USD = 1_000_000n;
export const HOUR = 3_600_000;
export const tier = (id: string, name: string, size: bigint, fee: bigint, bestDay: number | null = 5_000): ProgramRules => ({ id, name, accountSize: size * USD, fee: fee * USD, dailyLossBps: 300, maxDrawdownBps: 600, profitTargetBps: 1_000, minTradingDays: 3, bestDayMaxBps: bestDay, profitSplitBps: 8_000 });
export const TIERS = [tier("pixel_knight", "Pixel Knight", 1_000n, 10n, null), tier("squire", "Squire", 5_000n, 39n), tier("knight", "Knight", 10_000n, 79n)];
const SOL: Market = { symbol: "SOL", class: "crypto", maxLeverage: 10, tradable: true };

export type Reply = "fill" | "reject" | "lose" | "fill_then_silent" | "silent";

export class FakeGaruda implements Venue {
  price = 100n * 100_000_000n;
  /** Other markets, by symbol. SOL is always there, at `price`. */
  others = new Map<string, bigint>();
  /** Markets that do not answer. */
  readonly mute = new Set<string>();
  stage = "evaluation";
  mode: "sandbox" | "connected" = "connected";
  /** What happens to the next orders, first to last; then every order fills. */
  replies: Reply[] = [];
  down = false;
  /** Bars of a market that keeps rising, for playbooks that need an edge to be found. */
  rising = false;
  scopes = ["read", "trade"];
  readonly received: { key: string; order: VenueOrder }[] = [];
  readonly secrets = new Set<string>();
  book: PaperAccount;
  /** Runs while the account is being read, to land something in the middle of a step. */
  midStep: (() => Promise<unknown>) | null = null;
  /** A position someone else opened on the account. */
  foreign: AccountView["positions"] = [];

  constructor(private readonly clock: Clock) {
    this.book = openPaper(5_000n * USD, clock.now());
  }

  private of = (symbol: string): bigint => this.others.get(symbol) ?? this.price;
  private up(): Promise<void> {
    return this.down ? Promise.reject(new VenueError(503, "maintenance")) : Promise.resolve();
  }
  private view(): VenueAccount {
    this.book = rollDay(this.book, this.clock.now());
    const v = viewPaper(this.book, TIERS[1] ?? tier("x", "x", 1n, 1n), this.of(this.book.position?.symbol ?? ""));
    return { ...v, positions: [...v.positions, ...this.foreign], id: "acct-1", mode: this.mode, tier: "squire", stage: this.mode === "connected" ? this.stage : null };
  }

  rules = async (): Promise<ProgramRules[]> => (await this.up(), TIERS);
  markets = async (): Promise<Market[]> => (await this.up(), [SOL, ...[...this.others.keys()].map((symbol) => ({ ...SOL, symbol }))]);
  candles = async (symbol: string, _t: string, from: number, to: number): Promise<Candle[]> => {
    await this.up();
    if (this.mute.has(symbol)) throw new VenueError(502, `no ${symbol}`);
    const price = this.others.get(symbol) ?? this.price;
    const out: Candle[] = [];
    const last = Math.floor(to / HOUR) * HOUR;
    for (let t = Math.max(Math.ceil(from / HOUR) * HOUR, last - 60 * HOUR); t <= last; t += HOUR) out.push({ time: t, open: price, high: price, low: price, close: price });
    if (!this.rising) return out;
    // Two steps up, one down, so trades win unevenly and the spread is not zero.
    let p = price;
    return Array.from({ length: 400 }, (_, i): Candle => {
      const open = p;
      p = (p * (i % 3 === 2 ? 9_960n : 10_090n)) / 10_000n;
      return { time: last - (399 - i) * HOUR, open, close: p, high: open > p ? open : p, low: open < p ? open : p };
    });
  };
  key = async (k: VenueKey) => {
    await this.up();
    this.secrets.add(k.secret);
    return { mode: this.mode, scopes: this.scopes, accountId: "acct-1" };
  };
  account = async (k: VenueKey): Promise<VenueAccount> => {
    await this.up();
    this.secrets.add(k.secret);
    const run = this.midStep;
    this.midStep = null;
    if (run !== null) await run();
    return this.view();
  };
  order = async (_k: VenueKey, o: VenueOrder, key: string): Promise<OrderResult> => {
    this.received.push({ key, order: o });
    const reply = this.replies.shift() ?? "fill";
    await Promise.resolve();
    if (reply === "reject") return { kind: "rejected", reason: "insufficient margin" };
    if (reply === "lose") return { kind: "unknown", reason: "Garuda could not be reached" };
    if (reply === "silent") throw new Error("the worker died before sending");
    const now = this.clock.now();
    const r = o.reduceOnly ? paperClose(this.book, this.of(o.symbol), now) : paperOpen(this.book, { symbol: o.symbol, side: o.side === "buy" ? "long" : "short", size: o.size }, this.of(o.symbol), now);
    if (r === null) return { kind: "rejected", reason: "nothing to do" };
    this.book = r.account;
    return reply === "fill_then_silent" ? { kind: "unknown", reason: "Garuda did not answer in time" } : { kind: "accepted", account: this.view() };
  };
}
