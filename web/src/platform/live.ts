import { z } from "zod";

// Phoenix's public price stream (https://docs.phoenix.trade/api/websocket), the exchange Garuda's prices
// come from. One connection for the page, shared by whatever is on it, for drawing only (SPEC.md "Live
// prices"). It is told which markets to send and nothing else (MN-RT-3).

const URL_ = "wss://perp-api.phoenix.trade/v1/ws";
/** Silence after which the prices are no longer called live, and the connection is made again. */
export const SILENT_MS = 15_000;
const IDLE_MS = 3_000;
const SLOWEST_MS = 30_000;

const Px = z.number().positive();
const Candle = z.object({ channel: z.literal("candle"), symbol: z.string(), timeframe: z.string(), candle: z.object({ time: z.number().int().positive(), open: Px, high: Px, low: Px, close: Px }) });
const Stat = z.object({ symbol: z.string(), markPrice: Px, prevDayMarkPrice: z.number().catch(0), openInterest: z.number().min(0), dayVolumeUsd: z.number().min(0), eightHourFundingRate: z.number() });
const Stats = z.object({ channel: z.literal("marketStatsV2"), stats: z.array(z.unknown()) });

/** Unix ms, open, high, low, close. */
export type LiveBar = readonly [number, number, number, number, number];
export interface LiveStat {
  readonly price: number;
  /** Percent since this time yesterday; null when yesterday's price is not known. */
  readonly change: number | null;
  readonly volumeUsd: number;
  readonly openUsd: number;
  /** Percent of the position a long pays a short every eight hours. */
  readonly funding: number;
}
export type Message = { readonly kind: "bar"; readonly symbol: string; readonly timeframe: string; readonly bar: LiveBar } | { readonly kind: "stats"; readonly stats: ReadonlyMap<string, LiveStat> };

/** One message, or null for one that is not a price or makes no sense. */
export function readMessage(text: string): Message | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const c = Candle.safeParse(raw);
  if (c.success) {
    const { time, open, high, low, close } = c.data.candle;
    if (low > Math.min(open, close) || high < Math.max(open, close)) return null;
    // Seconds on the wire, milliseconds here.
    return { kind: "bar", symbol: c.data.symbol, timeframe: c.data.timeframe, bar: [time * 1_000, open, high, low, close] };
  }
  const s = Stats.safeParse(raw);
  if (!s.success) return null;
  const stats = new Map<string, LiveStat>();
  for (const row of s.data.stats) {
    const r = Stat.safeParse(row);
    if (!r.success) continue;
    const { markPrice, prevDayMarkPrice: was } = r.data;
    stats.set(r.data.symbol, { price: markPrice, change: was > 0 ? (markPrice / was - 1) * 100 : null, volumeUsd: r.data.dayVolumeUsd, openUsd: r.data.openInterest * markPrice, funding: r.data.eightHourFundingRate });
  }
  return { kind: "stats", stats };
}

export interface Socket {
  readonly send: (text: string) => void;
  readonly close: () => void;
}
export interface Hears {
  readonly open: () => void;
  readonly message: (text: string) => void;
  readonly closed: () => void;
}
export interface Deps {
  readonly connect: (h: Hears) => Socket;
  /** Runs `f` once after `ms`, and returns how to call it off. */
  readonly later: (f: () => void, ms: number) => () => void;
}
type Subscription = { readonly channel: "candles"; readonly symbol: string; readonly timeframe: string } | { readonly channel: "marketStatsV2" };
export interface Live {
  readonly bars: (symbol: string, timeframe: string, hear: (b: LiveBar) => void) => () => void;
  readonly stats: (hear: (s: ReadonlyMap<string, LiveStat>) => void) => () => void;
  /** Whether prices are arriving now. */
  readonly isLive: () => boolean;
  readonly onLive: (hear: () => void) => () => void;
}

export function newLive(d: Deps): Live {
  const topics = new Map<string, { readonly sub: Subscription; readonly hears: Set<(m: Message) => void> }>();
  const watchers = new Set<() => void>();
  let socket: Socket | null = null;
  let open = false;
  let live = false;
  let fails = 0;
  let stopWait: (() => void) | null = null;
  let stopWatch: (() => void) | null = null;
  const setLive = (v: boolean): void => {
    if (live === v) return;
    live = v;
    for (const w of watchers) w();
  };
  const say = (type: "subscribe" | "unsubscribe", subscription: Subscription): void => {
    if (open) socket?.send(JSON.stringify({ type, subscription }));
  };
  const drop = (): void => {
    const old = socket;
    socket = null;
    open = false;
    stopWatch?.();
    stopWatch = null;
    setLive(false);
    old?.close();
  };
  const again = (): void => {
    drop();
    stopWait?.();
    stopWait = null;
    if (topics.size === 0) return;
    const wait = Math.min(SLOWEST_MS, 1_000 * 2 ** Math.min(fails, 5));
    fails += 1;
    stopWait = d.later(start, wait);
  };
  const watch = (): void => {
    stopWatch?.();
    stopWatch = d.later(again, SILENT_MS);
  };
  function start(): void {
    stopWait?.();
    stopWait = null;
    if (socket !== null || topics.size === 0) return;
    // Only the newest connection is listened to: a late word from an old one is nobody's.
    const mine: Hears = {
      open: () => {
        if (current !== mine) return;
        open = true;
        for (const t of topics.values()) say("subscribe", t.sub);
      },
      message: (text) => {
        if (current !== mine || socket === null) return;
        const m = readMessage(text);
        if (m === null) return;
        fails = 0;
        watch();
        setLive(true);
        const key = m.kind === "bar" ? keyOf({ channel: "candles", symbol: m.symbol, timeframe: m.timeframe }) : keyOf({ channel: "marketStatsV2" });
        for (const h of topics.get(key)?.hears ?? []) h(m);
      },
      closed: () => {
        if (current === mine && socket !== null) again();
      },
    };
    current = mine;
    watch();
    socket = d.connect(mine);
  }
  let current: Hears | null = null;
  const join = (sub: Subscription, hear: (m: Message) => void): (() => void) => {
    const key = keyOf(sub);
    const topic = topics.get(key) ?? { sub, hears: new Set() };
    if (!topics.has(key)) {
      topics.set(key, topic);
      say("subscribe", sub);
    }
    topic.hears.add(hear);
    if (stopWait === null) start();
    return () => {
      topic.hears.delete(hear);
      if (topic.hears.size > 0 || topics.get(key) !== topic) return;
      topics.delete(key);
      say("unsubscribe", sub);
      // Going from one page to the next should not open the connection again.
      if (topics.size === 0)
        d.later(() => {
          if (topics.size === 0) drop();
        }, IDLE_MS);
    };
  };
  return {
    bars: (symbol, timeframe, hear) => join({ channel: "candles", symbol, timeframe }, (m) => (m.kind === "bar" ? hear(m.bar) : undefined)),
    stats: (hear) => join({ channel: "marketStatsV2" }, (m) => (m.kind === "stats" ? hear(m.stats) : undefined)),
    isLive: () => live,
    onLive: (hear) => {
      watchers.add(hear);
      return () => watchers.delete(hear);
    },
  };
}
const keyOf = (s: Subscription): string => (s.channel === "candles" ? `${s.symbol} ${s.timeframe}` : s.channel);

export const live = newLive({
  connect: (h) => {
    const ws = new WebSocket(URL_);
    ws.addEventListener("open", h.open);
    ws.addEventListener("message", (e: MessageEvent<unknown>) => (typeof e.data === "string" ? h.message(e.data) : undefined));
    ws.addEventListener("close", h.closed);
    return { send: (t) => ws.send(t), close: () => ws.close() };
  },
  later: (f, ms) => {
    const id = window.setTimeout(f, ms);
    return () => window.clearTimeout(id);
  },
});
