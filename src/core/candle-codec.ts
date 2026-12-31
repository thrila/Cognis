import type { Candle } from "../model/venue.js";

// Candles as compact text, for a page of them in one database row (SPEC.md "Market store").
// Bars are joined by ";". Each is five base-36 integers joined by ",": bars since the last one,
// then open against the last close, and high, low and close against this open. About 14 to 20
// characters a bar, and exact: decode(encode(x)) is x for every page.

const DIGITS = /^-?[0-9a-z]+$/;

function parse(text: string): bigint {
  if (!DIGITS.test(text)) throw new Error("candle page is damaged");
  const negative = text.startsWith("-");
  let v = 0n;
  for (const ch of negative ? text.slice(1) : text) v = v * 36n + BigInt(Number.parseInt(ch, 36));
  return negative ? -v : v;
}

/** `candles` are in time order, their times whole multiples of `barMs` apart. */
export function encodeCandles(candles: readonly Candle[], barMs: number): string {
  let time = candles[0]?.time ?? 0;
  let close = 0n;
  return candles
    .map((c) => {
      const steps = (c.time - time) / barMs;
      if (!Number.isSafeInteger(steps) || steps < 0) throw new Error("candles are off the bar grid or out of order");
      const parts = [BigInt(steps), c.open - close, c.high - c.open, c.low - c.open, c.close - c.open].map((v) => v.toString(36)).join(",");
      time = c.time;
      close = c.close;
      return parts;
    })
    .join(";");
}

export function decodeCandles(text: string, first: number, barMs: number): Candle[] {
  let time = first;
  let last = 0n;
  if (text === "") return [];
  return text.split(";").map((bar) => {
    const [steps, open, high, low, close, extra] = bar.split(",");
    if (steps === undefined || open === undefined || high === undefined || low === undefined || close === undefined || extra !== undefined) throw new Error("candle page is damaged");
    time += Number(parse(steps)) * barMs;
    const o = last + parse(open);
    last = o + parse(close);
    return { time, open: o, high: o + parse(high), low: o + parse(low), close: last };
  });
}

/**
 * The bars' volumes, kept beside a page and not in it: pages written before volume was read stay
 * as they are, and get theirs once. One base-36 integer a bar, empty where it is not known.
 */
export const encodeVolumes = (candles: readonly Candle[]): string => candles.map((c) => c.volume?.toString(36) ?? "").join(";");

/** Null is a page whose volumes were never asked for: none of its bars has one. */
export function withVolumes(candles: readonly Candle[], text: string | null): Candle[] {
  if (text === null) return [...candles];
  const all = text.split(";");
  if (candles.length > 0 && all.length !== candles.length) throw new Error("candle page is damaged");
  return candles.map((c, i) => {
    const v = all[i] ?? "";
    return v === "" ? c : { ...c, volume: parse(v) };
  });
}
