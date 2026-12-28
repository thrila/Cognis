import { z } from "zod";
import { type LogStep, type StepKind } from "../model/steps.js";

// What a strategy did, step by step, SPEC.md "Strategy logs": what it saw, what it decided, what
// was sent and filled, and how the trade was followed. One schema for a test over history, a run
// on paper, a live run and what an agent adds to it.

/** What an agent may write. Orders, fills and limits are Cognis's to write (MN-LG-2). */
export const AGENT_KINDS = ["signal", "decision", "track", "note"] as const;

const MAX_TEXT = 500;

/** The thread of a trade: its market and the bar whose close asked for it. */
export const threadOf = (symbol: string, bar: number): string => `${symbol}@${String(bar)}`;

/** Values that are numbers a log can hold; the rest are left out. */
export const tidy = (values: Readonly<Record<string, number | null | undefined>>): Record<string, number> =>
  Object.fromEntries(Object.entries(values).flatMap(([k, v]) => (v === null || v === undefined || !Number.isFinite(v) ? [] : [[k, Number(v.toPrecision(8))]])));

export const step = (kind: StepKind, name: string, text: string, more: Partial<Omit<LogStep, "kind" | "name" | "text">> = {}): LogStep => ({ symbol: null, bar: null, thread: null, signals: [], values: {}, ...more, kind, name, text: text.slice(0, MAX_TEXT) });

/** What an agent sends with log_step. */
export const AgentStep = z.strictObject({
  kind: z.enum(AGENT_KINDS).describe("signal: something you saw. decision: what you chose to do about it, and why. track: how it is going since. note: anything else"),
  name: z.string().trim().min(1).max(60).describe("a few words, such as \"ETF news\" or \"kept it open\""),
  text: z.string().trim().min(1).max(MAX_TEXT).describe("one or two plain sentences a person can follow"),
  symbol: z.string().max(60).optional(),
  thread: z.string().max(80).optional().describe("the thread of the trade it is about, from get_strategy_log, so it is shown with that trade"),
  signals: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  values: z.record(z.string().min(1).max(40), z.number()).default({}).refine((v) => Object.keys(v).length <= 12, "at most 12 values"),
});
export type AgentStep = z.output<typeof AgentStep>;

export interface SignalTally {
  readonly name: string;
  readonly seen: number;
  readonly trades: number;
  readonly wins: number;
  /** Dollars, or SOL for tokens. */
  readonly pnl: number;
}
/** How each signal has done: times it turned on, trades it was behind, and how the closed ones ended. */
export function tally(steps: readonly Pick<LogStep, "kind" | "name" | "signals" | "values">[]): SignalTally[] {
  const by = new Map<string, { seen: number; trades: number; wins: number; pnl: number }>();
  const of = (name: string) => {
    const kept = by.get(name) ?? { seen: 0, trades: 0, wins: 0, pnl: 0 };
    by.set(name, kept);
    return kept;
  };
  for (const s of steps) {
    if (s.kind === "signal" && s.values["on"] === 1) of(s.name).seen += 1;
    if (s.kind !== "fill") continue;
    const pnl = s.values["pnl"];
    for (const name of new Set(s.signals)) {
      const t = of(name);
      if (pnl === undefined) t.trades += 1;
      else {
        t.pnl += pnl;
        if (pnl > 0) t.wins += 1;
      }
    }
  }
  return [...by].map(([name, t]) => ({ name, ...t, pnl: Number(t.pnl.toFixed(4)) })).sort((a, b) => b.trades - a.trades || b.seen - a.seen || a.name.localeCompare(b.name));
}

export const stepSchema = () => ({
  kinds: {
    signal: "a named signal of the file turned on or off (values.on is 1 or 0)",
    decision: "what was chosen and why: open, skip, wait, pass over, close",
    order: "an order sent to the venue, or refused by it",
    fill: "a trade opened, or closed (values.pnl)",
    track: "an open trade being followed: its stop moved, or a signal behind it changed",
    limit: "one of your limits paused or stopped the run",
    note: 'a line the file wrote with note("text", value), or one an agent added',
  },
  fields: { at: "when it was written", bar: "open time of the bar it is about", thread: "steps of one trade share it, from its signal to its close", signals: "the signals that were on", values: "numbers, by name", by: "cognis, or the agent that wrote it" },
  write: { tool: "log_step", input: z.toJSONSchema(AgentStep, { io: "input" }) },
  in_a_file: 'note("heat", rsi(close, 14)) writes a line on each bar it is reached. signal("dip", heat < 30) is logged by itself when it turns on and off.',
});
