import { SLIP_BPS } from "./guardrails.js";
import type { Facts } from "./script/values.js";

// What an order book says about a trade, SPEC.md "Limit entries and the order-book check". Pure.
// It can only refuse a trade. No book history exists, so no test ever uses it (MN-LO-6).

/** Dollars waiting near the middle. Each band counts everything from the middle out to `bps`. */
export interface BookView {
  readonly spreadBps: number;
  readonly bands: readonly { readonly bps: number; readonly bidUsd: number; readonly askUsd: number }[];
  readonly fundingEightHourPct?: number;
  readonly openInterestUsd?: number;
}
export type BookAnswer = { readonly ok: true; readonly lean: number } | { readonly ok: false; readonly lean: number | null; readonly why: string };

/** A market order pays this much slippage each way on paper: a wider spread would cost more than was charged. */
export const MAX_SPREAD_BPS = SLIP_BPS * 2;
/** A wall: this many times the dollars on the other side of its ring, and this share of all in view. */
const WALL = 3;
const WALL_SHARE = 0.25;
/** The most of the nearest ring a market order may take. */
const SHARE = 0.25;

interface Ring {
  readonly bid: number;
  readonly ask: number;
}
/** The bands as rings that do not overlap, nearest first. */
function ringsOf(book: BookView): Ring[] {
  const bands = [...book.bands].sort((a, b) => a.bps - b.bps);
  return bands.map((b, i) => ({ bid: Math.max(0, b.bidUsd - (bands[i - 1]?.bidUsd ?? 0)), ask: Math.max(0, b.askUsd - (bands[i - 1]?.askUsd ?? 0)) }));
}

/**
 * From -1, all sellers, to 1, all buyers. Dollars in a nearer ring count for more. Weighed by
 * dollars, not ring by ring: far rings are often a few hundred dollars on one side only.
 */
export function leanOf(book: BookView): number | null {
  const rings = ringsOf(book);
  let gap = 0;
  let all = 0;
  for (const [i, { bid, ask }] of rings.entries()) {
    const weight = rings.length - i;
    gap += weight * (bid - ask);
    all += weight * (bid + ask);
  }
  return all > 0 ? gap / all : null;
}

const whole = (v: number): string => `$${Math.round(v).toLocaleString("en-US")}`;

/** Whether the book is with a trade. A book that is missing refuses it (MN-LO-5). */
export function askBook(book: BookView | null, side: "long" | "short", need: number): BookAnswer {
  const lean = book === null ? null : leanOf(book);
  if (book === null || lean === null || !Number.isFinite(lean)) return { ok: false, lean: null, why: "The order book could not be read." };
  const no = (why: string): BookAnswer => ({ ok: false, lean, why });
  if (!(book.spreadBps <= MAX_SPREAD_BPS)) return no(`The spread is ${book.spreadBps.toFixed(1)} bps, wider than ${String(MAX_SPREAD_BPS)}.`);
  const long = side === "long";
  const rings = ringsOf(book);
  const seen = rings.reduce((sum, r) => sum + r.bid + r.ask, 0);
  const wall = rings.map((r) => (long ? { against: r.ask, with: r.bid } : { against: r.bid, with: r.ask })).find((r) => r.against > WALL * r.with && r.against >= WALL_SHARE * seen);
  if (wall !== undefined) return no(`A wall of ${whole(wall.against)} stands against the trade.`);
  const towards = long ? lean : -lean;
  return towards >= need ? { ok: true, lean } : no(`The order book leans ${towards.toFixed(2)} towards the trade: the file asks for ${String(need)}.`);
}

/** Whether a market order of this many dollars fits in what waits nearest on the side it takes from. */
export function fitsBook(book: BookView, side: "long" | "short", usd: number): boolean {
  const near = ringsOf(book)[0];
  return near !== undefined && usd <= SHARE * (side === "long" ? near.ask : near.bid);
}

/** Where the dollars that `min_depth` asks for must be waiting. */
const DEPTH_BPS = 25;
/**
 * Why the market as it is now refuses a trade, or null. It has no way to say more than no: a fact
 * can stop a trade and never start one or make it larger (MN-WL-2). One that is missing refuses.
 */
export function askFacts(now: BookView | null, side: "long" | "short", facts: Facts): string | null {
  if (now === null) return "The market's live numbers could not be read.";
  const near = now.bands.filter((b) => b.bps <= DEPTH_BPS);
  const thin = near.length === 0 ? NaN : Math.min(Math.max(...near.map((b) => b.bidUsd)), Math.max(...near.map((b) => b.askUsd)));
  const pays = (side === "long" ? 1 : -1) * (now.fundingEightHourPct ?? NaN);
  // Each is written so that a number that is missing fails it.
  if (facts.spread !== undefined && !(now.spreadBps <= facts.spread)) return `The spread is ${now.spreadBps.toFixed(1)} bps: the file allows ${String(facts.spread)}.`;
  if (facts.depth !== undefined && !(thin >= facts.depth)) return Number.isFinite(thin) ? `${whole(thin)} waits near the price on the thinner side: the file asks for ${whole(facts.depth)}.` : "How much waits near the price could not be read.";
  if (facts.funding !== undefined && !(pays <= facts.funding)) return Number.isFinite(pays) ? `The trade would pay ${pays.toFixed(4)}% funding every 8 hours: the file allows ${String(facts.funding)}%.` : "Funding could not be read.";
  if (facts.interest !== undefined && !((now.openInterestUsd ?? NaN) >= facts.interest)) return now.openInterestUsd === undefined ? "Open interest could not be read." : `Open interest is ${whole(now.openInterestUsd)}: the file asks for ${whole(facts.interest)}.`;
  return null;
}
