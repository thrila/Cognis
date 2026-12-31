import { z } from "zod";
import type { Market } from "./backtest.js";
import { divRound, notional, shift, toFixed, PRICE_SCALE } from "../model/fixed.js";
import { BAR_MS, type Candle, type Timeframe } from "./playbook.js";

// What-if markets, SPEC.md "Market scenarios": real bars with a made-up event in them. Pure: bars
// in, bars out, and a worse price for each fill where trading got dearer.

const PPM = 1_000_000n;
const MAX_BARS = 1_000;
const bars = z.number().int().min(1).max(500);
const When = z
  .union([
    z.strictObject({ bar: z.number().int().min(0).max(MAX_BARS) }),
    z.strictObject({ at_pct: z.number().min(0).max(100) }),
    z.strictObject({ after_first_trade: z.number().int().min(0).max(500) }),
  ])
  .describe("bar: counted from the start of the replay. at_pct: how far through it. after_first_trade: this many bars after the strategy's first trade that lasts long enough to meet it opens");
const Symbols = z.array(z.string().regex(/^[A-Z0-9]{1,16}$/)).min(1).max(6).optional().describe("the markets it happens in; all when left out");
const Band = z.object({ within_pct: z.number().min(0).max(50), bid_usd: z.number().min(0).max(1e12), ask_usd: z.number().min(0).max(1e12) });

const EventInput = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("move"), when: When, symbols: Symbols, pct: z.number().min(-95).max(500), bars, back_pct: z.number().min(0).max(100).default(0), back_bars: bars.default(1) }).describe("price moves by pct over some bars, then gives back_pct of it back over back_bars"),
  z.strictObject({ type: z.literal("gap"), when: When, symbols: Symbols, pct: z.number().min(-95).max(500) }).describe("price jumps between two bars: a stop fills past its price"),
  z.strictObject({ type: z.literal("wick"), when: When, symbols: Symbols, pct: z.number().min(-95).max(500) }).describe("price spikes and is back within one bar"),
  z.strictObject({ type: z.literal("swings"), when: When, symbols: Symbols, times: z.number().min(0).max(5), bars }).describe("every move is this many times as large; 0 is a dead market"),
  z.strictObject({ type: z.literal("costs"), when: When, symbols: Symbols, bps: z.number().int().min(1).max(1_000), bars }).describe("each fill is this much worse"),
  z.strictObject({ type: z.literal("thin_book"), when: When, symbols: Symbols, near: z.array(Band).min(1).max(10), left_pct: z.number().min(1).max(100).default(100), bars }).describe("fills walk this order book. near: exactly what get_order_book returns. left_pct: how much of it is still there"),
  z.strictObject({ type: z.literal("silence"), when: When, symbols: Symbols, bars }).describe("prices stop reaching the strategy; the market goes on and stops still work"),
]);
const Bar = z.tuple([z.number().positive().max(1e9), z.number().positive().max(1e9), z.number().positive().max(1e9), z.number().positive().max(1e9)]);
export const MarketScenarioInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  about: z.string().trim().max(300).default(""),
  bars: z.number().int().min(50).max(MAX_BARS).default(300).describe("how many of the newest real bars to replay, up to the sealed part"),
  events: z.array(EventInput).max(12).default([]),
  prices: z.array(z.strictObject({ symbol: z.string().regex(/^[A-Z0-9]{1,16}$/), bars: z.array(Bar).min(1).max(MAX_BARS) })).max(6).default([]).describe("your own bars as [open, high, low, close]. They carry on from the last real one, scaled to join it"),
});
export type MarketScenario = z.output<typeof MarketScenarioInput>;
export type MarketEvent = MarketScenario["events"][number];

export interface ScenarioIssue {
  readonly path: string;
  readonly message: string;
}
export function parseMarketScenario(input: unknown): { ok: true; scenario: MarketScenario } | { ok: false; issues: ScenarioIssue[] } {
  const r = MarketScenarioInput.safeParse(input);
  if (!r.success) return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })) };
  const issues: ScenarioIssue[] = [];
  if (r.data.events.length + r.data.prices.length === 0) issues.push({ path: "events", message: "give it at least one event, or prices of your own" });
  for (const [i, p] of r.data.prices.entries())
    for (const [k, [o, h, l, c]] of p.bars.entries()) if (h < Math.max(o, c) || l > Math.min(o, c)) issues.push({ path: `prices.${String(i)}.bars.${String(k)}`, message: "a bar is [open, high, low, close]: its high is the highest and its low the lowest" });
  for (const [i, e] of r.data.events.entries())
    if (e.type === "thin_book" && e.near.some((b, k) => k > 0 && (b.within_pct <= (e.near[k - 1]?.within_pct ?? 0) || b.bid_usd < (e.near[k - 1]?.bid_usd ?? 0) || b.ask_usd < (e.near[k - 1]?.ask_usd ?? 0)))) issues.push({ path: `events.${String(i)}.near`, message: "bands go outwards, each counting the ones inside it" });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, scenario: r.data };
}
/** Which kind of saved scenario this is: one for strategy files, or shocks for a recorded pool. */
export const isMarketScenario = (input: unknown): boolean => typeof input === "object" && input !== null && ("events" in input || "prices" in input);

const FIRST = { after_first_trade: 2 };
export const MARKET_PRESETS: Readonly<Record<string, MarketScenario>> = {
  calm: { name: "As it happened", about: "The real bars, nothing changed.", bars: 300, events: [], prices: [] },
  flash_crash: { name: "Flash crash", about: "Down 15% in 3 bars just after a trade opens, most of it back within 12.", bars: 300, events: [{ type: "move", when: FIRST, pct: -15, bars: 3, back_pct: 70, back_bars: 12 }], prices: [] },
  squeeze: { name: "Short squeeze", about: "Up 20% in 4 bars just after a trade opens, half of it back.", bars: 300, events: [{ type: "move", when: FIRST, pct: 20, bars: 4, back_pct: 50, back_bars: 20 }], prices: [] },
  gap_down: { name: "Gap past the stop", about: "Price opens 8% lower, so a stop fills well below where it was set.", bars: 300, events: [{ type: "gap", when: FIRST, pct: -8 }], prices: [] },
  whipsaw: { name: "Whipsaw", about: "Moves twice as large for 60 bars.", bars: 300, events: [{ type: "swings", when: { at_pct: 40 }, times: 2, bars: 60 }], prices: [] },
  dead_market: { name: "Dead market", about: "Almost nothing moves for 100 bars, while costs double.", bars: 300, events: [{ type: "swings", when: { at_pct: 30 }, times: 0.1, bars: 100 }, { type: "costs", when: { at_pct: 30 }, bps: 5, bars: 100 }], prices: [] },
  thin_book: { name: "Thin order book", about: "Buyers and sellers step away: each fill walks the book.", bars: 300, events: [{ type: "thin_book", when: { at_pct: 0 }, near: [{ within_pct: 0.1, bid_usd: 2_000, ask_usd: 2_000 }, { within_pct: 0.5, bid_usd: 10_000, ask_usd: 10_000 }, { within_pct: 2, bid_usd: 40_000, ask_usd: 40_000 }], left_pct: 100, bars: 500 }], prices: [] },
  feed_down: { name: "Prices stop", about: "Nothing reaches the strategy for 24 bars while price falls 6%.", bars: 300, events: [{ type: "silence", when: FIRST, bars: 24 }, { type: "move", when: FIRST, pct: -6, bars: 12, back_pct: 0, back_bars: 1 }], prices: [] },
};

/** The replay's bars: the newest before the seal, then the scenario's own (MN-MS-2: `sealed` is already cut off). */
export function replayOf<M extends Pick<Market, "symbol" | "candles">>(sealed: readonly M[], s: MarketScenario, timeframe: Timeframe): { markets: M[]; from: number } {
  const barMs = BAR_MS[timeframe];
  const end = Math.max(0, ...sealed.map((m) => m.candles.at(-1)?.time ?? 0));
  const added = Math.max(0, ...s.prices.map((p) => p.bars.length));
  const markets = sealed.map((m): M => {
    const own = s.prices.find((p) => p.symbol === m.symbol);
    const last = m.candles.at(-1);
    const first = own?.bars[0]?.[0];
    if (own === undefined || last === undefined || first === undefined) return m;
    const to = (v: number): bigint => atLeastOne(divRound((toFixed(v, PRICE_SCALE) ?? 1n) * last.close, toFixed(first, PRICE_SCALE) ?? 1n));
    return { ...m, candles: [...m.candles, ...own.bars.map(([o, h, l, c], k): Candle => ({ time: end + barMs * (k + 1), open: to(o), high: to(h), low: to(l), close: to(c) }))] };
  });
  const times = [...new Set(sealed.flatMap((m) => m.candles.map((c) => c.time)))].sort((a, b) => a - b);
  return { markets, from: times[Math.max(0, times.length - Math.max(1, s.bars - added))] ?? 0 };
}

/** An event with the time it starts, or null when it waits for a trade that never came. */
export interface Placed {
  readonly event: MarketEvent;
  readonly at: number | null;
  /** The first time after it, when it ends. */
  readonly until: number | null;
}
const span = (e: MarketEvent): number => (e.type === "gap" || e.type === "wick" ? 1 : e.type === "move" ? e.bars + (e.back_pct > 0 ? e.back_bars : 0) : e.bars);
export function place(events: readonly MarketEvent[], times: readonly number[], firstTrade: number | null, barMs: number): Placed[] {
  return events.map((event) => {
    const { when } = event;
    let k: number | null;
    if ("bar" in when) k = when.bar;
    else if ("at_pct" in when) k = Math.floor((times.length * when.at_pct) / 100);
    else {
      const opened = firstTrade === null ? -1 : times.indexOf(firstTrade);
      k = opened < 0 ? null : opened + when.after_first_trade;
    }
    const at = k === null ? null : (times[k] ?? null);
    return { event, at, until: at === null || k === null ? null : (times[k + span(event)] ?? (times.at(-1) ?? at) + barMs) };
  });
}

/** When the trade opens that these events wait for: the first one still open when the last of them starts, or else the first. */
export function tradeToMeet(events: readonly MarketEvent[], trades: readonly { readonly openedAt: number; readonly closedAt: number }[], times: readonly number[]): number | null {
  const wait = Math.max(0, ...events.map((e) => ("after_first_trade" in e.when ? e.when.after_first_trade : 0)));
  const lasts = trades.find((t) => t.closedAt > (times[times.indexOf(t.openedAt) + wait] ?? Infinity));
  return (lasts ?? trades[0])?.openedAt ?? null;
}

const atLeastOne = (v: bigint): bigint => (v < 1n ? 1n : v);
const ppm = (pct: number): bigint => BigInt(Math.round(pct * 10_000));
const by = (v: bigint, factor: bigint): bigint => (factor === PPM ? v : atLeastOne(divRound(v * factor, PPM)));

/** What a move or a gap has done to the price `edge` bars after it starts, in parts per million. */
function levelAt(e: Extract<MarketEvent, { type: "move" | "gap" }>, edge: number): bigint {
  const full = ppm(e.pct);
  if (e.type === "gap") return PPM + full;
  if (edge <= e.bars) return PPM + divRound(full * BigInt(Math.max(0, edge)), BigInt(e.bars));
  const back = BigInt(Math.min(edge - e.bars, e.back_bars));
  return PPM + full - divRound(full * ppm(e.back_pct) * back, PPM * BigInt(e.back_bars));
}

const concerns = (e: MarketEvent, symbol: string): boolean => e.symbols === undefined || e.symbols.includes(symbol);

/** One market's bars with the events in them. Before the first event they are the bars given (MN-MS-1). */
export function shaken(symbol: string, candles: readonly Candle[], placed: readonly Placed[]): readonly Candle[] {
  const mine = placed.flatMap(({ event, at }) => {
    if (at === null || !concerns(event, symbol)) return [];
    const i = candles.findIndex((c) => c.time >= at);
    return i < 0 ? [] : [{ event, i }];
  });
  if (mine.length === 0) return candles;
  const start = Math.min(...mine.map((m) => m.i));
  const out: Candle[] = candles.slice(0, start);
  // The path with wilder or calmer swings, which later bars carry on from.
  let real = candles[start - 1]?.close ?? candles[start]?.open ?? 1n;
  let path = real;
  for (const [i, c] of candles.entries()) {
    if (i < start) continue;
    let times = 100n;
    for (const { event, i: s } of mine) if (event.type === "swings" && i >= s && i < s + event.bars) times = divRound(times * BigInt(Math.round(event.times * 100)), 100n);
    const drawn = (p: bigint): bigint => (times === 100n && path === real ? p : atLeastOne(path + divRound((p - real) * times * path, real * 100n)));
    let [open, high, low, close] = [drawn(c.open), drawn(c.high), drawn(c.low), drawn(c.close)];
    path = close;
    real = c.close;
    let [from, to] = [PPM, PPM];
    for (const { event, i: s } of mine) {
      if (i < s || (event.type !== "move" && event.type !== "gap")) continue;
      from = divRound(from * levelAt(event, i - s), PPM);
      to = divRound(to * levelAt(event, i - s + 1), PPM);
    }
    [open, high, low, close] = [by(open, from), big(by(high, from), by(high, to)), small(by(low, from), by(low, to)), by(close, to)];
    for (const { event, i: s } of mine) {
      if (event.type !== "wick" || i !== s) continue;
      if (event.pct < 0) low = small(low, by(small(open, close), PPM + ppm(event.pct)));
      else high = big(high, by(big(open, close), PPM + ppm(event.pct)));
    }
    // What traded stays what it was: an event says what price did, not how much changed hands.
    out.push({ time: c.time, open, high: big(high, open, close), low: small(low, open, close), close, ...(c.volume === undefined ? {} : { volume: c.volume }) });
  }
  return out;
}
const big = (...v: readonly bigint[]): bigint => v.reduce((a, b) => (b > a ? b : a));
const small = (...v: readonly bigint[]): bigint => v.reduce((a, b) => (b < a ? b : a));

const active = (p: Placed, symbol: string, time: number): boolean => p.at !== null && p.until !== null && time >= p.at && time < p.until && concerns(p.event, symbol);

/** How far from the price an order of this size fills on a thin book, bps. Each slice at the far edge of its band. */
export function walkBps(e: Pick<Extract<MarketEvent, { type: "thin_book" }>, "near" | "left_pct">, buy: boolean, usd: number): number {
  if (usd <= 0) return 0;
  let left = usd;
  let cost = 0;
  let inside = 0;
  let edge = 0;
  for (const b of e.near) {
    const upTo = ((buy ? b.ask_usd : b.bid_usd) * e.left_pct) / 100;
    const take = Math.min(left, Math.max(0, upTo - inside));
    edge = b.within_pct * 100;
    cost += take * edge;
    left -= take;
    inside = upTo;
    if (left <= 0) break;
  }
  return Math.min(9_000, Math.ceil((cost + left * edge * 2) / usd));
}

/** The price an order really gets (MN-MS-4: never better than `price`). */
export const fillIn =
  (placed: readonly Placed[]) =>
  (o: { readonly symbol: string; readonly time: number; readonly buy: boolean; readonly size: bigint; readonly price: bigint }): bigint => {
    let bps = 0;
    for (const p of placed) {
      if (!active(p, o.symbol, o.time)) continue;
      if (p.event.type === "costs") bps += p.event.bps;
      if (p.event.type === "thin_book") bps += walkBps(p.event, o.buy, Number(notional(o.size, o.price)) / 1e6);
    }
    return bps === 0 ? o.price : atLeastOne(shift(o.price, Math.min(9_500, bps), o.buy));
  };
export const silentIn =
  (placed: readonly Placed[]) =>
  (symbol: string, time: number): boolean =>
    placed.some((p) => p.event.type === "silence" && active(p, symbol, time));

export const marketScenarioSchema = (): unknown => z.toJSONSchema(MarketScenarioInput, { io: "input" });
