import { z } from "zod";
import { ANY_MARKET, NEW_MEMORY, type Memory } from "./decide.js";
import type { PaperAccount } from "./paper.js";

// What a deployment remembers between ticks, as the JSON kept in its row. Money and prices are
// decimal strings there, never JSON numbers.

const Big = z.string().regex(/^-?\d{1,40}$/).transform(BigInt);
const Names = z.array(z.string());
const Side = z.enum(["long", "short"]);

const PlanJson = z.object({ symbol: z.string(), side: Side, stopBps: z.number().int(), takeBps: z.number().int().nullable(), holdBars: z.number().int().nullable(), trailBps: z.number().int().nullable().default(null), sizePct: z.number().int().min(1).max(100).default(100), limit: z.object({ bps: z.number().int().min(1), bars: z.number().int().min(1) }).optional(), book: z.number().optional() }).transform(({ limit, book, ...p }) => ({ ...p, ...(limit === undefined ? {} : { limit }), ...(book === undefined ? {} : { book }) }));
const PartJson = z.object({ left: z.string().nullable(), op: z.string(), right: z.string().nullable(), a: z.number().nullable(), b: z.number().nullable(), yes: z.boolean() });
const CheckJson = z.object({ name: z.string(), on: z.boolean().nullable(), any: z.boolean(), parts: z.array(PartJson) });
const MemoryJson = z.object({
  day: z.number().int(),
  tradesToday: z.number().int().min(0),
  lossesInRow: z.number().int().min(0),
  open: z.object({ symbol: z.string().nullable().default(null), holdBars: z.number().int().nullable().default(null), side: Side, size: Big, entry: Big, stop: Big, take: Big.nullable(), bar: z.number().int(), balanceBefore: Big, trailBps: z.number().int().nullable().default(null), trailedTo: z.number().int().nullable().default(null), because: Names.default([]), notedTo: z.number().int().nullable().default(null), signalBar: z.number().int().optional() }).transform(({ signalBar, ...t }) => (signalBar === undefined ? t : { ...t, signalBar })).nullable(),
  judged: z.record(z.string(), z.number().int()).default({}),
  /** In a state saved before strategies had a universe: the last bar judged in its only market. */
  judgedBar: z.number().int().optional(),
  asked: PlanJson.nullable().default(null),
  askedFor: Names.default([]),
  resting: z.object({ plan: PlanJson, price: Big, size: Big, bar: z.number().int(), until: z.number().int(), because: Names }).nullable().default(null),
  lit: z.record(z.string(), Names).default({}),
  looks: z.record(z.string(), z.object({ bar: z.number().int(), checks: z.array(CheckJson) })).default({}),
  toldAt: z.number().int().default(0),
  waitUntil: z.number().int(),
  pausedDay: z.number().int().nullable(),
  days: z.array(z.number().int()),
}).transform(({ judgedBar, ...m }): Memory => (judgedBar === undefined ? m : { ...m, judged: { [ANY_MARKET]: judgedBar, ...m.judged } }));
export const PaperJson = z.object({
  starting: Big,
  balance: Big,
  startOfDay: Big,
  day: z.number().int(),
  position: z.object({ symbol: z.string(), side: Side, size: Big, entry: Big }).nullable(),
  days: z.array(z.object({ day: z.number().int(), pnl: Big })),
  lockedDay: z.number().int().nullable(),
  breached: z.boolean(),
});
/** The account as last seen, for the desk. */
const SeenJson = z.object({ at: z.number().int(), price: Big, equity: Big, balance: Big, startOfDay: Big, starting: Big, why: z.string() });
const StateJson = z.object({
  memory: MemoryJson,
  paper: PaperJson.nullable(),
  seen: SeenJson.nullable(),
  /** Ticks in a row that could not reach the venue. */
  failures: z.number().int().min(0),
  /** Orders in a row the venue refused. */
  rejections: z.number().int().min(0),
  lastPoint: z.number().int(),
});

export interface ExecState {
  readonly memory: Memory;
  readonly paper: PaperAccount | null;
  readonly seen: z.output<typeof SeenJson> | null;
  readonly failures: number;
  readonly rejections: number;
  readonly lastPoint: number;
}

export const newState = (paper: PaperAccount | null): ExecState => ({ memory: NEW_MEMORY, paper, seen: null, failures: 0, rejections: 0, lastPoint: 0 });

export const encodeState = (s: ExecState): string => JSON.stringify(s, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));

/** Throws on a row that does not parse: a deployment never trades on a guessed state. */
export const decodeState = (text: string): ExecState => StateJson.parse(JSON.parse(text));
