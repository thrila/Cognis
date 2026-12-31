import { z } from "zod";

// A what-if market as the builder holds it: a list of events with a few numbers each. Pure.

export const EVENT_TYPES = ["move", "gap", "wick", "swings", "costs", "thin_book", "silence"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export interface Field {
  readonly name: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly unit: "%" | "bars" | "x" | "bps";
}
const bars = (value: number): Field => ({ name: "bars", label: "Lasts", min: 1, max: 100, step: 1, value, unit: "bars" });
const pct = (value: number, min = -60, max = 100): Field => ({ name: "pct", label: "Price moves", min, max, step: 1, value, unit: "%" });
export const EVENTS: Readonly<Record<EventType, { readonly label: string; readonly about: string; readonly fields: readonly Field[] }>> = {
  move: { label: "Move", about: "Price runs one way, then gives some back.", fields: [pct(-15), { ...bars(3), label: "Over" }, { name: "back_pct", label: "Comes back", min: 0, max: 100, step: 5, value: 50, unit: "%" }, { name: "back_bars", label: "Back over", min: 1, max: 100, step: 1, value: 12, unit: "bars" }] },
  gap: { label: "Gap", about: "Price jumps between two bars, past any stop.", fields: [pct(-8)] },
  wick: { label: "Wick", about: "A spike that is gone within one bar.", fields: [pct(-10)] },
  swings: { label: "Swings", about: "Every move larger, or none at all.", fields: [{ name: "times", label: "Moves", min: 0, max: 5, step: 0.25, value: 2, unit: "x" }, bars(60)] },
  costs: { label: "Costs", about: "Every fill is worse.", fields: [{ name: "bps", label: "Each fill", min: 1, max: 500, step: 1, value: 30, unit: "bps" }, bars(60)] },
  thin_book: { label: "Order book", about: "Fills walk the order book, as deep as you leave it.", fields: [{ name: "left_pct", label: "Orders left", min: 1, max: 100, step: 1, value: 10, unit: "%" }, bars(60)] },
  silence: { label: "No prices", about: "Prices stop arriving. The market does not.", fields: [bars(20)] },
};
export const showField = (f: Field, v: number): string => (f.unit === "%" ? `${f.name === "pct" && v > 0 ? "+" : ""}${String(v)}%` : f.unit === "x" ? `${String(v)}x` : f.unit === "bps" ? `${(v / 100).toFixed(2)}% worse` : `${String(v)} bar${v === 1 ? "" : "s"}`);

const Band = z.object({ within_pct: z.number(), bid_usd: z.number(), ask_usd: z.number() });
export type Band = z.infer<typeof Band>;
export interface DraftEvent {
  readonly key: number;
  readonly type: EventType;
  /** Bars after the first trade opens, or how far through the replay. */
  readonly when: { readonly after_first_trade: number } | { readonly at_pct: number };
  readonly numbers: Readonly<Record<string, number>>;
  readonly near: readonly Band[];
}
export interface Draft {
  readonly name: string;
  readonly events: readonly DraftEvent[];
}
/** A simulated book for when none was read: $2k within 0.1%, $10k within 0.5%, $40k within 2%. */
export const PLAIN_BOOK: readonly Band[] = [
  { within_pct: 0.1, bid_usd: 2_000, ask_usd: 2_000 },
  { within_pct: 0.5, bid_usd: 10_000, ask_usd: 10_000 },
  { within_pct: 2, bid_usd: 40_000, ask_usd: 40_000 },
];
export const newEvent = (key: number, type: EventType): DraftEvent => ({ key, type, when: { after_first_trade: 2 }, numbers: Object.fromEntries(EVENTS[type].fields.map((f) => [f.name, f.value])), near: type === "thin_book" ? PLAIN_BOOK : [] });

export const toWire = (d: Draft): unknown => ({ name: d.name.trim() === "" ? "My scenario" : d.name.trim(), events: d.events.map((e) => ({ type: e.type, when: e.when, ...e.numbers, ...(e.type === "thin_book" ? { near: e.near.map(({ within_pct, bid_usd, ask_usd }) => ({ within_pct, bid_usd, ask_usd })) } : {}) })) });

const When = z.union([z.object({ after_first_trade: z.number() }), z.object({ at_pct: z.number() })]);
const Spec = z.object({ name: z.string(), prices: z.array(z.unknown()).default([]), events: z.array(z.looseObject({ type: z.enum(EVENT_TYPES), when: z.record(z.string(), z.number()), near: z.array(Band).default([]) })) });
/** A scenario to edit, or null when it holds something the builder has no control for: an agent's own prices, or a market picked by name. */
export function draftOf(spec: unknown): Draft | null {
  const r = Spec.safeParse(spec);
  if (!r.success || r.data.prices.length > 0) return null;
  const events: DraftEvent[] = [];
  for (const [key, e] of r.data.events.entries()) {
    const when = When.safeParse(e.when);
    if (!when.success || "symbols" in e) return null;
    const numbers = Object.fromEntries(EVENTS[e.type].fields.map((f) => [f.name, typeof e[f.name] === "number" ? Number(e[f.name]) : f.name === "back_pct" ? 0 : f.name === "back_bars" ? 1 : f.name === "left_pct" ? 100 : f.value]));
    events.push({ key, type: e.type, when: when.data, numbers, near: e.near });
  }
  return { name: r.data.name, events };
}

const POINTS = 48;
const START = 0.32;
/** The outline of a scenario on a quiet simulated line: `[before, after]` heights to draw it small. */
export function sketchOf(d: Draft | null): { readonly line: readonly number[]; readonly broken: readonly (readonly [number, number])[] } {
  const line = Array.from({ length: POINTS }, (_, i) => 1 + 0.012 * Math.sin(i / 2.1) + 0.008 * Math.sin(i / 0.9));
  const broken: [number, number][] = [];
  for (const e of d?.events ?? []) {
    const n = (k: string): number => e.numbers[k] ?? 0;
    const from = Math.round(POINTS * ("at_pct" in e.when ? e.when.at_pct / 100 : START));
    const span = (b: number): number => Math.max(1, Math.round(Math.min(POINTS * 0.5, b / 2)));
    const scale = (i: number, by: number): void => void (line[i] = Math.max(0.02, (line[i] ?? 1) * (1 + by / 100)));
    if (e.type === "move" || e.type === "gap") {
      const down = e.type === "gap" ? 1 : span(n("bars"));
      const back = span(n("back_bars"));
      for (let i = from; i < POINTS; i += 1) {
        const there = Math.min(1, (i - from + 1) / down);
        const returned = e.type === "gap" ? 0 : Math.max(0, Math.min(1, (i - from + 1 - down) / back)) * (n("back_pct") / 100);
        scale(i, n("pct") * there * (1 - returned));
      }
    } else if (e.type === "wick") scale(Math.min(POINTS - 1, from), n("pct"));
    else if (e.type === "swings") for (let i = from; i < Math.min(POINTS, from + span(n("bars"))); i += 1) line[i] = 1 + ((line[i] ?? 1) - 1) * n("times") * 2;
    else broken.push([from, Math.min(POINTS - 1, from + span(n("bars")))]);
  }
  return { line, broken };
}
