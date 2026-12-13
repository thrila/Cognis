import { z } from "zod";

// CoinGecko's on-chain WebSocket messages and REST pool details, parsed before anything uses
// them (MN-TR-3: data that failed parsing is never written to a tape). Field names are the
// provider's short keys, read from docs.coingecko.com on 2026-12-11:
//   OnchainTrade (G2): websocket/onchaintrade
//   OnchainOHLCV (G3): websocket/onchainohlcv
//   OnchainPoolStats (G5): websocket/onchainpoolstats
//   Pool details: reference/pool-address
// Objects are not strict: the provider adds fields (txf and bn arrived on 2026-11-18), and an
// added field must not stop recording. Every field the recorder reads is required and typed.

const amount = z.number().finite().nonnegative();
const address = z.string().min(1).max(100);
const network = z.string().min(1).max(40);

export const OnchainTrade = z.object({
  c: z.literal("G2"),
  n: network,
  pa: address,
  tx: z.string().min(1).max(200),
  ty: z.enum(["b", "s"]),
  to: amount,
  toq: amount,
  vo: amount,
  pu: amount,
  pc: amount.nullish(),
  txf: z.string().max(100).nullish(),
  bn: z.number().int().nonnegative().nullish(),
  /** UNIX milliseconds (the other channels use seconds). */
  t: z.number().int().positive(),
});
export type OnchainTrade = z.output<typeof OnchainTrade>;

export const OnchainOhlcv = z.object({
  ch: z.literal("G3"),
  n: network,
  pa: address,
  to: z.enum(["base", "quote"]),
  i: z.string().min(1).max(8),
  o: amount,
  h: amount,
  l: amount,
  c: amount,
  v: amount,
  /** Candle open time, UNIX seconds. */
  t: z.number().int().positive(),
});
export type OnchainOhlcv = z.output<typeof OnchainOhlcv>;

const Window = z.object({ b: amount, s: amount, by: amount.nullish(), sl: amount.nullish(), bvo: amount, svo: amount });

export const OnchainPoolStats = z.object({
  c: z.literal("G5"),
  n: network,
  pa: address,
  m5: Window,
  h1: Window,
  h24: Window,
  /** UNIX seconds. */
  t: z.number().int().positive(),
});
export type OnchainPoolStats = z.output<typeof OnchainPoolStats>;

/** Connection and subscription replies: nothing in them is recorded. */
const Control = z.union([
  z.object({ type: z.enum(["welcome", "ping", "confirm_subscription", "reject_subscription", "disconnect"]) }),
  z.object({ code: z.number().int(), message: z.string().max(2_000) }),
]);

export type StreamMessage =
  | { kind: "trade"; trade: OnchainTrade }
  | { kind: "ohlcv"; candle: OnchainOhlcv }
  | { kind: "pool_stats"; stats: OnchainPoolStats }
  | { kind: "control"; code: number | null; type: string | null }
  /** Did not parse. Counted and logged, never recorded. */
  | { kind: "rejected"; reason: string };

const reject = (reason: string): StreamMessage => ({ kind: "rejected", reason: reason.slice(0, 200) });

const firstIssue = (e: z.ZodError): string => {
  const i = e.issues[0];
  return i === undefined ? "invalid" : `${i.path.map(String).join(".") || "(root)"}: ${i.message}`;
};

/** One WebSocket frame. Data may arrive bare or wrapped as { identifier, message }. */
export function parseStreamMessage(text: string): StreamMessage {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return reject("not JSON");
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return reject("not an object");
  const body: unknown = "message" in json && typeof json.message === "object" && json.message !== null ? json.message : json;
  if (typeof body !== "object" || body === null) return reject("not an object");

  if ("c" in body && body.c === "G2") {
    const r = OnchainTrade.safeParse(body);
    return r.success ? { kind: "trade", trade: r.data } : reject(`trade ${firstIssue(r.error)}`);
  }
  if ("ch" in body && body.ch === "G3") {
    const r = OnchainOhlcv.safeParse(body);
    return r.success ? { kind: "ohlcv", candle: r.data } : reject(`ohlcv ${firstIssue(r.error)}`);
  }
  if ("c" in body && body.c === "G5") {
    const r = OnchainPoolStats.safeParse(body);
    return r.success ? { kind: "pool_stats", stats: r.data } : reject(`pool_stats ${firstIssue(r.error)}`);
  }
  const control = Control.safeParse(json);
  if (control.success) {
    const v = control.data;
    return { kind: "control", code: "code" in v ? v.code : null, type: "type" in v ? v.type : null };
  }
  return reject("unknown message");
}

/** A decimal string as the REST API sends it ("6838.7966"); never parsed into a float here. */
const decimalString = z.string().regex(/^[0-9]+(\.[0-9]+)?$/, "expected a non-negative decimal string").max(120);

const Timeframes = z.object({ m5: decimalString, h1: decimalString, h24: decimalString });
const Transactions = z.object({ buys: z.number().int().nonnegative(), sells: z.number().int().nonnegative() });

export const PoolDetails = z.object({
  data: z.object({
    id: z.string().max(200),
    attributes: z.object({
      address,
      name: z.string().max(200),
      base_token_price_usd: decimalString,
      quote_token_price_usd: decimalString,
      base_token_price_quote_token: decimalString,
      /** Null for some pools CoinGecko has no liquidity figure for. */
      reserve_in_usd: decimalString.nullable(),
      /** Token amounts in the pool; present with include_composition=true. Without them,
       * reserves are split 50/50 from reserve_in_usd and the pool is flagged approximate. */
      base_token_balance: decimalString.nullish(),
      quote_token_balance: decimalString.nullish(),
      pool_fee_percentage: decimalString.nullish(),
      /** Price times supply: PumpSwap's market cap, which sets its fee tier. */
      fdv_usd: decimalString.nullish(),
      volume_usd: Timeframes,
      transactions: z.object({ m5: Transactions, h1: Transactions, h24: Transactions }),
    }),
    relationships: z.object({
      base_token: z.object({ data: z.object({ id: z.string().max(200) }) }),
      quote_token: z.object({ data: z.object({ id: z.string().max(200) }) }),
      dex: z.object({ data: z.object({ id: z.string().max(100) }) }),
    }),
  }),
});
export type PoolDetails = z.output<typeof PoolDetails>;

/** REST "Trades by Pool Address" (reference/pool-trades-contract-address): the last 300 trades
 * of the past 24 hours. On a buy the pool takes quote and gives base; on a sell the reverse. */
export const PoolTrades = z.object({
  data: z
    .array(
      z.object({
        attributes: z.object({
          tx_hash: z.string().min(1).max(200),
          kind: z.enum(["buy", "sell"]),
          from_token_amount: decimalString,
          to_token_amount: decimalString,
          price_from_in_usd: decimalString,
          price_to_in_usd: decimalString,
          /** ISO 8601 UTC. */
          block_timestamp: z.iso.datetime({ offset: true }),
        }),
      }),
    )
    .max(1_000),
});
export type PoolTrades = z.output<typeof PoolTrades>;

const Token = z.object({
  id: z.string().max(200),
  type: z.literal("token"),
  attributes: z.object({ address, symbol: z.string().max(100), decimals: z.number().int().min(0).max(30) }),
});

/** REST "Top Pools by Network" with include=base_token,quote_token: candidates for a tape. */
const TopPool = PoolDetails.shape.data;

/** A page whose pools are each parsed on their own: one malformed pool is left out, not the page (MN-TR-3). */
export const TopPools = z.object({
  data: z
    .array(z.unknown())
    .max(100)
    .transform((items) => items.flatMap((item) => {
      const pool = TopPool.safeParse(item);
      return pool.success ? [pool.data] : [];
    })),
  included: z.array(z.union([Token, z.object({ type: z.string() })])).max(300).default([]),
});
export type TopPools = z.output<typeof TopPools>;

export const tokenOf = (included: TopPools["included"], id: string): { address: string; symbol: string; decimals: number } | null => {
  for (const t of included) {
    const parsed = Token.safeParse(t);
    if (parsed.success && parsed.data.id === id) return parsed.data.attributes;
  }
  return null;
};

const Confirmation = z.object({ type: z.literal("confirm_subscription"), identifier: z.string().max(200) });
const Identifier = z.object({ channel: z.string().max(100) });

/** The channel a "confirm_subscription" frame confirms, or null for any other frame. */
export function confirmedChannel(text: string): string | null {
  if (!text.includes("confirm_subscription")) return null;
  try {
    const c = Confirmation.safeParse(JSON.parse(text));
    if (!c.success) return null;
    const id = Identifier.safeParse(JSON.parse(c.data.identifier));
    return id.success ? id.data.channel : null;
  } catch {
    return null;
  }
}
