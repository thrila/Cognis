import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { confirm, DAY_MS, emptyLimits, expired, finish, nextAlarm, release, reserve, settleExpired, type LimitState } from "./limits.js";

// Reference model of spec/tla/RunLimits.tla. Each request moves through the same states as
// the TLA+ model; the real state machine runs alongside, and after every command we check
// MN-RU-4 (ConcurrentLimit) and MN-RU-3 (IdempotentStart) on the "store" (created rows).

const LIMIT = 3;
const LEASE = 1_000;
const RUN_LEASE = 10 ** 12; // running slots never time out in this model, as in the TLA+ model

type Pc = "reserved" | "running" | "done" | "failed" | "lost" | "rejected" | "duplicate";

interface World {
  state: LimitState;
  now: number;
  pc: Map<string, Pc>;
  key: Map<string, string | null>;
  created: Set<string>; // rows in D1
  running: Set<string>; // runs actually executing
  nextId: number;
}

const check = (w: World): void => {
  // MN-RU-4
  expect(w.running.size).toBeLessThanOrEqual(LIMIT);
  expect(w.state.slots.length).toBeLessThanOrEqual(LIMIT);
  // MN-RU-3
  const keys = [...w.created].map((r) => w.key.get(r)).filter((k) => k !== null && k !== undefined);
  expect(new Set(keys).size).toBe(keys.length);
  // every executing run holds a slot
  for (const r of w.running) expect(w.state.slots.some((s) => s.runId === r)).toBe(true);
};

const inPc = (w: World, pc: Pc): string[] => [...w.pc].filter(([, p]) => p === pc).map(([r]) => r);

type Cmd = fc.Command<object, World>;
const cmd = (name: string, can: (w: World) => boolean, run: (w: World) => void): Cmd => ({
  check: () => true,
  run: (_m, w) => {
    if (!can(w)) return;
    run(w);
    check(w);
  },
  toString: () => name,
});

const reserveCmd = (key: string | null) =>
  cmd(`reserve(${key})`, () => true, (w) => {
    const runId = `r${w.nextId++}`;
    w.key.set(runId, key);
    const { state, outcome } = reserve(w.state, { runId, idempotencyKey: key, now: w.now, leaseMs: LEASE, concurrentLimit: LIMIT, dailyLimit: 10_000 });
    w.state = state;
    w.pc.set(runId, outcome.kind === "reserved" ? "reserved" : outcome.kind === "duplicate" ? "duplicate" : "rejected");
    if (outcome.kind === "duplicate") expect(w.key.get(outcome.runId)).toBe(key);
  });

const onFirst = (name: string, pc: Pc, act: (w: World, r: string) => void) =>
  cmd(name, (w) => inPc(w, pc).length > 0, (w) => {
    const r = inPc(w, pc)[0];
    if (r !== undefined) act(w, r);
  });

const commands = [
  fc.constantFrom(null, "k1", "k2").map(reserveCmd),
  fc.constant(onFirst("createOk", "reserved", (w, r) => {
    w.created.add(r);
    w.running.add(r);
    w.pc.set(r, "running");
    w.state = confirm(w.state, r, w.now, RUN_LEASE);
  })),
  fc.constant(onFirst("createFail", "reserved", (w, r) => {
    w.pc.set(r, "failed");
    w.state = release(w.state, r);
  })),
  fc.constant(onFirst("crashBeforeWrite", "reserved", (w, r) => w.pc.set(r, "lost"))),
  fc.constant(onFirst("crashAfterWrite", "reserved", (w, r) => {
    w.created.add(r);
    w.running.add(r);
    w.pc.set(r, "lost");
  })),
  fc.constant(cmd("expire", () => true, (w) => {
    w.now += LEASE;
    for (const slot of expired(w.state, w.now)) {
      w.state = settleExpired(w.state, slot, w.created.has(slot.runId), w.now, RUN_LEASE);
      const p = w.pc.get(slot.runId);
      if (p === "lost" || p === "reserved") w.pc.set(slot.runId, w.created.has(slot.runId) ? "running" : "failed");
    }
  })),
  fc.constant(onFirst("finish", "running", (w, r) => {
    w.running.delete(r);
    w.pc.set(r, "done");
    w.state = finish(w.state, r);
  })),
];

describe("run limits (RunLimits.tla, reference model)", () => {
  it("never exceeds the limit and never creates two runs for one key", () => {
    fc.assert(
      fc.property(fc.commands(commands, { maxCommands: 60 }), (cmds) => {
        const w: World = { state: emptyLimits(), now: 0, pc: new Map(), key: new Map(), created: new Set(), running: new Set(), nextId: 0 };
        fc.modelRun(() => ({ model: {}, real: w }), cmds);
      }),
      { numRuns: 400 },
    );
  });
});

describe("run limits, examples", () => {
  const base = { idempotencyKey: null, now: 0, leaseMs: LEASE, concurrentLimit: 2, dailyLimit: 3 };

  it("refuses past the concurrent and daily limits, and resets the daily count each UTC day", () => {
    let s = emptyLimits();
    for (const runId of ["a", "b"]) s = reserve(s, { ...base, runId }).state;
    expect(reserve(s, { ...base, runId: "c" }).outcome).toEqual({ kind: "concurrent_limit", active: 2 });
    s = finish(s, "a");
    s = reserve(s, { ...base, runId: "c" }).state;
    s = finish(finish(s, "b"), "c");
    expect(reserve(s, { ...base, runId: "d" }).outcome).toEqual({ kind: "daily_limit", startedToday: 3 });
    expect(reserve(s, { ...base, runId: "d", now: DAY_MS }).outcome).toEqual({ kind: "reserved" });
  });

  it("keeps a finished run's key and frees a released one", () => {
    let s = reserve(emptyLimits(), { ...base, runId: "a", idempotencyKey: "k" }).state;
    s = finish(confirm(s, "a", 0, 50), "a");
    expect(reserve(s, { ...base, runId: "b", idempotencyKey: "k" }).outcome).toEqual({ kind: "duplicate", runId: "a" });
    let t = reserve(emptyLimits(), { ...base, runId: "a", idempotencyKey: "k" }).state;
    t = release(t, "a");
    expect(release(t, "zzz")).toBe(t);
    expect(reserve(t, { ...base, runId: "b", idempotencyKey: "k" }).outcome).toEqual({ kind: "reserved" });
  });

  it("schedules the alarm at the earliest lease and treats an overdue running slot as ended", () => {
    expect(nextAlarm(emptyLimits())).toBeNull();
    let s = reserve(emptyLimits(), { ...base, runId: "a", now: 10 }).state;
    s = reserve(s, { ...base, runId: "b", now: 5 }).state;
    expect(nextAlarm(s)).toBe(5 + LEASE);
    expect(expired(s, 5 + LEASE - 1)).toEqual([]);
    s = confirm(s, "b", 0, 20);
    const [slot] = expired(s, 20);
    expect(slot?.runId).toBe("b");
    if (slot !== undefined) expect(settleExpired(s, slot, true, 20, 20).slots.map((x) => x.runId)).toEqual(["a"]);
  });
});
