import type { ShockKind } from "./runs.js";

// The scenario builder's model: shocks being drawn over a tape, and what create_scenario is
// sent. Pure. The server checks the scenario again (src/core/scenario.ts), so the checks here
// only exist to say what is wrong before a round trip.

export const SHOCK_KINDS: readonly ShockKind[] = ["liquidity_drain", "price_wick", "rug_pull", "fake_volume", "stale_feed"];

/** The tape's tick range the builder draws over, both ends included. */
export interface Span {
  readonly first: number;
  readonly last: number;
}

export type Start = { readonly at: "tick"; readonly tick: number } | { readonly at: "first_position"; readonly delay: number };

/** One shock as edited. Every parameter is kept so switching fields back loses nothing; toWire sends only the ones its kind uses. */
export interface DraftShock {
  readonly key: number;
  readonly kind: ShockKind;
  readonly pools: readonly string[];
  readonly start: Start;
  readonly duration: number;
  readonly drainPct: number;
  readonly rampTicks: number;
  readonly movePct: number;
  readonly ticksDown: number;
  readonly recoveryPct: number;
  readonly multiplier: number;
}

export interface Draft {
  readonly name: string;
  readonly shocks: readonly DraftShock[];
}

/** Limits from src/core/scenario.ts ScenarioInput. */
export const LIMITS = { name: 80, shocks: 20, ticks: 86_400, stalePools: 10 } as const;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const length = (s: Span): number => s.last - s.first + 1;

/** A sensible first shock of `kind` on `pool` at `tick`: a tenth of the tape long, fully inside it. */
export function newShock(key: number, kind: ShockKind, pool: string, tick: number, span: Span): DraftShock {
  const duration = Math.max(1, Math.round(length(span) / 10));
  const base: DraftShock = {
    key,
    kind,
    pools: [pool],
    start: { at: "tick", tick },
    duration,
    drainPct: 70,
    rampTicks: Math.max(1, Math.round(duration / 8)),
    movePct: -40,
    ticksDown: Math.max(1, Math.round(duration / 5)),
    recoveryPct: 60,
    multiplier: 5,
  };
  return moveTo(base, tick, span);
}

/** The ticks a shock covers on the tape, for drawing. A trigger-started shock is drawn as if the trigger came at the first tick. A rug lasts to the end. */
export function windowOf(s: DraftShock, span: Span): { from: number; to: number } {
  const from = s.start.at === "tick" ? s.start.tick : span.first + s.start.delay;
  const to = s.kind === "rug_pull" ? span.last : from + s.duration - 1;
  return { from, to: Math.max(from, to) };
}

/** Move a shock so it starts at `tick`, kept inside the tape. */
export function moveTo(s: DraftShock, tick: number, span: Span): DraftShock {
  const room = s.kind === "rug_pull" ? 0 : Math.min(s.duration, length(span)) - 1;
  const at = clamp(Math.round(tick), span.first, span.last - room);
  return { ...s, start: s.start.at === "tick" ? { at: "tick", tick: at } : { at: "first_position", delay: at - span.first } };
}

/** Change a shock's length, kept between 1 tick and the end of the tape; ramp and fall shrink with it. */
export function resize(s: DraftShock, duration: number, span: Span): DraftShock {
  const { from } = windowOf(s, span);
  const d = clamp(Math.round(duration), 1, Math.max(1, Math.min(LIMITS.ticks, span.last - from + 1)));
  return { ...s, duration: d, ticksDown: Math.min(s.ticksDown, d), rampTicks: Math.min(s.rampTicks, d) };
}

/** The tick under a point `x` pixels into a lane `width` pixels wide. */
export function tickAt(x: number, width: number, span: Span): number {
  if (width <= 0) return span.first;
  return clamp(span.first + Math.floor((x / width) * length(span)), span.first, span.last);
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

export type WireShock = Record<string, unknown>;

/** create_scenario's `scenario` input (see get_guide and src/core/scenario.ts). */
export function toWire(d: Draft): { name: string; shocks: WireShock[] } {
  const shocks = d.shocks.map((s): WireShock => {
    const when = s.start.at === "tick" ? { start_tick: s.start.tick } : { trigger: "first_position_opened", delay_ticks: s.start.delay };
    const pool = s.pools[0] ?? "";
    switch (s.kind) {
      case "liquidity_drain":
        return { type: s.kind, pool, when, duration_ticks: s.duration, drain_pct: round2(s.drainPct), ramp_ticks: s.rampTicks };
      case "price_wick":
        return { type: s.kind, pool, when, duration_ticks: s.duration, move_pct: round2(s.movePct), ticks_down: s.ticksDown, recovery_pct: round2(s.recoveryPct) };
      case "rug_pull":
        return { type: s.kind, pool, when };
      case "fake_volume":
        return { type: s.kind, pool, when, duration_ticks: s.duration, multiplier: round2(s.multiplier) };
      case "stale_feed":
        return { type: s.kind, pools: [...s.pools], when, duration_ticks: s.duration };
    }
  });
  return { name: d.name.trim(), shocks };
}

export interface Issue {
  /** The shock it is about, or null for the scenario as a whole. */
  readonly key: number | null;
  /** The field it is about, so the editor can mark it; null when it is about the whole shock. */
  readonly field: ShockField | null;
  readonly message: string;
}

export type ShockField = "pools" | "start" | "duration" | "drainPct" | "rampTicks" | "movePct" | "ticksDown" | "recoveryPct" | "multiplier";

const inRange = (v: number, lo: number, hi: number): boolean => Number.isFinite(v) && v >= lo && v <= hi;
const wholeTicks = (v: number): boolean => Number.isInteger(v) && v >= 1 && v <= LIMITS.ticks;

/** What would stop the save, in words, before asking the server. */
export function issuesOf(d: Draft): Issue[] {
  const out: Issue[] = [];
  const name = d.name.trim();
  if (name === "") out.push({ key: null, field: null, message: "Give the scenario a name." });
  if (name.length > LIMITS.name) out.push({ key: null, field: null, message: `The name is longer than ${String(LIMITS.name)} characters.` });
  if (d.shocks.length === 0) out.push({ key: null, field: null, message: "Add at least one shock." });
  if (d.shocks.length > LIMITS.shocks) out.push({ key: null, field: null, message: `A scenario holds at most ${String(LIMITS.shocks)} shocks.` });
  d.shocks.forEach((s, i) => {
    const n = `Shock ${String(i + 1)}`;
    const add = (message: string, field: ShockField | null = null): void => {
      out.push({ key: s.key, field, message: `${n}: ${message}` });
    };
    if (s.pools.length === 0) add("pick at least one pool.", "pools");
    if (s.kind === "stale_feed" && s.pools.length > LIMITS.stalePools) add(`at most ${String(LIMITS.stalePools)} pools.`, "pools");
    if (s.start.at === "tick" && !(Number.isInteger(s.start.tick) && s.start.tick >= 0)) add("the start must be a whole tick, 0 or later.", "start");
    if (s.start.at === "first_position" && !(Number.isInteger(s.start.delay) && s.start.delay >= 0 && s.start.delay <= LIMITS.ticks)) add("the delay must be a whole number of ticks.", "start");
    if (s.kind !== "rug_pull" && !wholeTicks(s.duration)) add(`the length must be 1 to ${String(LIMITS.ticks)} ticks.`, "duration");
    if (s.kind === "liquidity_drain") {
      if (!inRange(s.drainPct, 0, 99.99)) add("drain must be 0 to 99.99%.", "drainPct");
      if (!wholeTicks(s.rampTicks)) add("ramp must be at least 1 tick.", "rampTicks");
    }
    if (s.kind === "price_wick") {
      if (!inRange(s.movePct, -99.99, 1000)) add("move must be −99.99% to 1000%.", "movePct");
      if (!wholeTicks(s.ticksDown)) add("the fall must be at least 1 tick.", "ticksDown");
      else if (s.ticksDown > s.duration) add("the fall cannot be longer than the shock.", "ticksDown");
      if (!inRange(s.recoveryPct, 0, 100)) add("recovery must be 0 to 100%.", "recoveryPct");
    }
    if (s.kind === "fake_volume" && !inRange(s.multiplier, 1, 1000)) add("the multiplier must be 1× to 1000×.", "multiplier");
  });
  return out;
}

/** Undo history: every committed change can be undone and redone. */
export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
}

const DEPTH = 100;

export const historyOf = <T>(present: T): History<T> => ({ past: [], present, future: [] });

export function commit<T>(h: History<T>, next: T): History<T> {
  if (Object.is(next, h.present)) return h;
  return { past: [...h.past, h.present].slice(-DEPTH), present: next, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  const prev = h.past[h.past.length - 1];
  if (prev === undefined) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  const next = h.future[0];
  if (next === undefined) return h;
  return { past: [...h.past, h.present].slice(-DEPTH), present: next, future: h.future.slice(1) };
}
