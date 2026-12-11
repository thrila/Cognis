// Run limits for one API key: the state machine inside the KeyLimits Durable Object.
// Built to spec/tla/RunLimits.tla (the .ok configs):
// - reserve checks the idempotency key, checks the count and takes the slot in one step;
// - a reservation carries a lease; when it expires the caller asks the store whether the run
//   row exists, and the slot is kept (adopt) if it does and freed (release) only if not;
// - a finished run returns its slot but keeps its idempotency key, so a retry finds the run.
// Pure: no clock, no storage. The Durable Object passes `now` and persists the state.

import { emptyNotify, type NotifyState } from "./notify.js";

export const CONCURRENT_LIMIT = 5;
export const DAILY_LIMIT = 500;
export const DAY_MS = 86_400_000;

export interface Slot {
  runId: string;
  idempotencyKey: string | null;
  status: "reserved" | "running";
  leaseUntil: number;
}

export interface LimitState {
  slots: Slot[];
  /** Notification admission for the same key (core/notify.ts). */
  notify: NotifyState;
  /** idempotency key -> run id. Never removed by finish (MN-RU-3). */
  keys: Record<string, string>;
  day: number;
  startedToday: number;
}

export const emptyLimits = (): LimitState => ({ slots: [], notify: emptyNotify(), keys: {}, day: 0, startedToday: 0 });

export interface ReserveInput {
  runId: string;
  idempotencyKey: string | null;
  now: number;
  leaseMs: number;
  concurrentLimit: number;
  dailyLimit: number;
}

export type ReserveOutcome =
  | { kind: "reserved" }
  | { kind: "duplicate"; runId: string }
  | { kind: "concurrent_limit"; active: number }
  | { kind: "daily_limit"; startedToday: number };

const keyOwner = (s: LimitState, key: string | null): string | undefined => (key === null ? undefined : Object.hasOwn(s.keys, key) ? s.keys[key] : undefined);

/** The single atomic step (ReserveAtomic in RunLimits.tla). */
export function reserve(s: LimitState, r: ReserveInput): { state: LimitState; outcome: ReserveOutcome } {
  const existing = keyOwner(s, r.idempotencyKey);
  if (existing !== undefined) return { state: s, outcome: { kind: "duplicate", runId: existing } };
  const day = Math.floor(r.now / DAY_MS);
  const startedToday = day === s.day ? s.startedToday : 0;
  if (s.slots.length >= r.concurrentLimit) return { state: s, outcome: { kind: "concurrent_limit", active: s.slots.length } };
  if (startedToday >= r.dailyLimit) return { state: s, outcome: { kind: "daily_limit", startedToday } };
  const slot: Slot = { runId: r.runId, idempotencyKey: r.idempotencyKey, status: "reserved", leaseUntil: r.now + r.leaseMs };
  const keys = r.idempotencyKey === null ? s.keys : { ...s.keys, [r.idempotencyKey]: r.runId };
  return { state: { ...s, slots: [...s.slots, slot], keys, day, startedToday: startedToday + 1 }, outcome: { kind: "reserved" } };
}

/** The run row is written and the run started (CreateOk). The lease now bounds the run. */
export function confirm(s: LimitState, runId: string, now: number, runLeaseMs: number): LimitState {
  return { ...s, slots: s.slots.map((x) => (x.runId === runId ? { ...x, status: "running", leaseUntil: now + runLeaseMs } : x)) };
}

/** The run row was not written (CreateFail, or Expire with no row): free slot and key. */
export function release(s: LimitState, runId: string): LimitState {
  const slot = s.slots.find((x) => x.runId === runId);
  if (slot === undefined) return s;
  const keys = { ...s.keys };
  if (slot.idempotencyKey !== null && keys[slot.idempotencyKey] === runId) delete keys[slot.idempotencyKey];
  return { ...s, slots: s.slots.filter((x) => x.runId !== runId), keys };
}

/** The run ended (Finish): free the slot, keep the key. */
export function finish(s: LimitState, runId: string): LimitState {
  return { ...s, slots: s.slots.filter((x) => x.runId !== runId) };
}

/** Reservations whose lease has expired; the caller checks the store for each. */
export function expired(s: LimitState, now: number): Slot[] {
  return s.slots.filter((x) => x.leaseUntil <= now);
}

/**
 * Expire with reconciliation: `rowExists` is the store's answer for this run. A reserved slot
 * whose row exists is adopted as running; a running slot past its lease is treated as ended.
 */
export function settleExpired(s: LimitState, slot: Slot, rowExists: boolean, now: number, runLeaseMs: number): LimitState {
  if (slot.status === "running") return finish(s, slot.runId);
  return rowExists ? confirm(s, slot.runId, now, runLeaseMs) : release(s, slot.runId);
}

/** What the key may still start (SPEC.md "Append remaining quota to every response"). */
export interface Quota {
  runs_left_today: number;
  concurrent_free: number;
}

export function quota(s: LimitState, now: number, concurrentLimit: number, dailyLimit: number): Quota {
  const startedToday = Math.floor(now / DAY_MS) === s.day ? s.startedToday : 0;
  return { runs_left_today: Math.max(0, dailyLimit - startedToday), concurrent_free: Math.max(0, concurrentLimit - s.slots.length) };
}

export const nextAlarm = (s: LimitState): number | null => (s.slots.length === 0 ? null : Math.min(...s.slots.map((x) => x.leaseUntil)));
