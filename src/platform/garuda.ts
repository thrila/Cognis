import type { z } from "zod";
import { fromFixed, PRICE_SCALE, SIZE_SCALE } from "../model/fixed.js";
import { BAR_MS, GarudaAccount, GarudaCandles, GarudaError, GarudaKey, GarudaMarkets, GarudaRules, type Candle, type Market, type ProgramRules, type Timeframe, type VenueAccount, type VenueOrder } from "../model/venue.js";

// Garuda's API (https://garuda.markets/api/v1). The host is fixed here, redirects are refused
// and every request has a deadline, so a key can only ever go to Garuda (MN-EX-5). Errors carry
// Garuda's own words, never the request.

const BASE = "https://garuda.markets/api/v1";
export const VENUE_TIMEOUT_MS = 10_000;
/** Asked for many more bars than this, Garuda answers with another instrument's prices (MN-ST-3). */
export const MAX_BARS_PER_CALL = 2_200;

export type VenueFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: "manual"; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export interface VenueKey {
  readonly secret: string;
  /** Which evaluation a personal key acts on. */
  readonly accountId: string | null;
}

/**
 * "rejected": the venue answered that it did not take the order. "unknown": no answer that
 * settles it (a timeout, a 5xx, a reply that does not parse), so it may have filled.
 */
export type OrderResult = { kind: "accepted"; account: VenueAccount } | { kind: "rejected"; reason: string } | { kind: "unknown"; reason: string };

export class VenueError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "VenueError";
  }
}

export interface Venue {
  rules(): Promise<ProgramRules[]>;
  markets(): Promise<Market[]>;
  candles(symbol: string, timeframe: Timeframe, from: number, to: number): Promise<Candle[]>;
  key(k: VenueKey): Promise<z.output<typeof GarudaKey>>;
  account(k: VenueKey): Promise<VenueAccount>;
  order(k: VenueKey, o: VenueOrder, idempotencyKey: string): Promise<OrderResult>;
}

export function newGaruda(fetchFn: VenueFetch, timeoutMs = VENUE_TIMEOUT_MS): Venue {
  const send = async (method: string, path: string, k: VenueKey | null, extra: { body?: unknown; idem?: string } = {}): Promise<{ status: number; json: unknown }> => {
    const res = await fetchFn(`${BASE}${path}`, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: "application/json",
        ...(k === null ? {} : { authorization: `Bearer ${k.secret}` }),
        ...(k === null || k.accountId === null ? {} : { "x-garuda-account": k.accountId }),
        ...(extra.idem === undefined ? {} : { "idempotency-key": extra.idem }),
        ...(extra.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(extra.body === undefined ? {} : { body: JSON.stringify(extra.body) }),
    });
    const text = await res.text();
    try {
      const json: unknown = JSON.parse(text);
      return { status: res.status, json };
    } catch {
      return { status: res.status, json: null };
    }
  };
  const said = (json: unknown, status: number): string => {
    const e = GarudaError.safeParse(json);
    return (e.success ? (e.data.message ?? e.data.error) : undefined) ?? `Garuda answered ${String(status)}`;
  };
  const read = async <T>(path: string, k: VenueKey | null, schema: z.ZodType<T>): Promise<T> => {
    const r = await send("GET", path, k);
    if (r.status !== 200) throw new VenueError(r.status, said(r.json, r.status));
    const parsed = schema.safeParse(r.json);
    if (!parsed.success) throw new VenueError(502, `Garuda's reply to ${path.split("?")[0] ?? path} was not in the expected shape`);
    return parsed.data;
  };
  return {
    rules: () => read("/rules", null, GarudaRules),
    markets: () => read("/markets", null, GarudaMarkets),
    candles: (symbol, timeframe, from, to) =>
      to - from > MAX_BARS_PER_CALL * BAR_MS[timeframe]
        ? Promise.reject(new VenueError(400, `at most ${String(MAX_BARS_PER_CALL)} bars at once`))
        : read(`/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}&startTime=${String(from)}&endTime=${String(to)}`, null, GarudaCandles),
    key: (k) => read("/keys/self", k, GarudaKey),
    account: (k) => read("/account", k, GarudaAccount),
    order: async (k, o, idempotencyKey) => {
      const body = {
        symbol: o.symbol,
        side: o.side,
        size: fromFixed(o.size, SIZE_SCALE),
        type: "market",
        ...(o.reduceOnly ? { reduceOnly: true } : {}),
        ...(o.stop === null ? {} : { stopLoss: fromFixed(o.stop, PRICE_SCALE) }),
        ...(o.take === null ? {} : { takeProfit: fromFixed(o.take, PRICE_SCALE) }),
      };
      try {
        const r = await send("POST", "/orders", k, { body, idem: idempotencyKey });
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 409) return { kind: "rejected", reason: said(r.json, r.status) };
        const account = r.status === 200 || r.status === 201 ? GarudaAccount.safeParse(r.json) : null;
        return account?.success === true ? { kind: "accepted", account: account.data } : { kind: "unknown", reason: said(r.json, r.status) };
      } catch (e) {
        return { kind: "unknown", reason: e instanceof Error && e.name === "TimeoutError" ? "Garuda did not answer in time" : "Garuda could not be reached" };
      }
    },
  };
}
