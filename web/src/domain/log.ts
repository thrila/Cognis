import type { LogStep } from "../api/schemas.js";

// A strategy's log as people read it: what belongs to one trade together, the rest on its own.

export interface Group {
  readonly key: string;
  readonly thread: string | null;
  /** Oldest first, as it happened. */
  readonly steps: readonly LogStep[];
}
/** Newest group first. A thread stays whole, however much happened in between. */
export function groupsOf(steps: readonly LogStep[]): Group[] {
  const order = [...steps].map((s, i) => ({ s, i })).sort((a, b) => a.s.at - b.s.at || (a.s.id ?? a.i) - (b.s.id ?? b.i)).map(({ s }) => s);
  const threads = new Map<string, LogStep[]>();
  const groups: { key: string; thread: string | null; steps: LogStep[] }[] = [];
  for (const [i, s] of order.entries()) {
    const known = s.thread === null ? undefined : threads.get(s.thread);
    if (known !== undefined) {
      known.push(s);
      continue;
    }
    const made = { key: s.thread ?? `one-${String(s.id ?? i)}`, thread: s.thread, steps: [s] };
    if (s.thread !== null) threads.set(s.thread, made.steps);
    groups.push(made);
  }
  return groups.sort((a, b) => (b.steps.at(-1)?.at ?? 0) - (a.steps.at(-1)?.at ?? 0));
}

/** What became of it: a trade and its result, or what stopped it from being one. */
export function endOf(g: Group): { readonly text: string; readonly good: boolean | null } {
  const closed = g.steps.findLast((s) => s.kind === "fill" && s.name === "closed");
  if (closed !== undefined) {
    const pnl = closed.values["pnl"];
    return pnl === undefined ? { text: "Closed", good: null } : { text: pnl >= 0 ? "Closed up" : "Closed down", good: pnl >= 0 };
  }
  if (g.steps.some((s) => s.kind === "fill" && s.name === "opened")) return { text: "Open now", good: null };
  const said = g.steps.findLast((s) => s.kind === "decision");
  if (said !== undefined) return { text: said.name.startsWith("open") || said.name === "buy" ? "Asked to trade" : "No trade", good: null };
  return { text: g.steps.some((s) => s.kind === "limit") ? "Limit" : "Seen", good: null };
}

export const KIND: Readonly<Record<LogStep["kind"], string>> = { signal: "Signal", decision: "Decided", order: "Order", fill: "Fill", track: "Tracking", limit: "Limit", note: "Note" };

/** "claude" from "agent: claude"; null when Cognis wrote it. */
export const writerOf = (s: LogStep): string | null => (s.by?.startsWith("agent: ") === true ? s.by.slice("agent: ".length) : null);
/** Numbers worth showing beside a step: the ones its words do not already carry. */
export const numbersOf = (s: LogStep): readonly (readonly [string, number])[] => Object.entries(s.values).filter(([k, v]) => k !== "on" && !(k === "pnl" && s.kind === "fill") && !s.text.includes(String(v)));
