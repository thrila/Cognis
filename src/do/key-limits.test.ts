import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LimitState } from "../core/limits.js";
import { fixedClock } from "../platform/clock.js";
import { handleLimitRequest, LimitResponse, newKeyLimits, RESERVE_LEASE_MS, type LimitStore } from "./key-limits.js";

// MN-RU-3 / MN-RU-4 under any interleaving (fc.scheduler). Storage writes apply at once, as a
// Durable Object's put does, but resolve in whatever order the scheduler picks. The store
// check made by the alarm reads D1 when it is called and answers later, as a real query does.

const LIMIT = 2;

const memoryStore = (s: fc.Scheduler) => {
  const box: { saved: LimitState | undefined; alarm: number | null } = { saved: undefined, alarm: null };
  const store: LimitStore = {
    load: s.scheduleFunction(() => Promise.resolve(box.saved)),
    save: (state) => {
      box.saved = state;
      return s.schedule(Promise.resolve());
    },
    setAlarm: (at) => {
      box.alarm = at;
      return s.schedule(Promise.resolve());
    },
  };
  return { box, store };
};

describe("KeyLimits Durable Object", () => {
  it("never exceeds the limit or reuses a key, under any interleaving", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.array(fc.record({ key: fc.constantFrom(null, "k1", "k2"), confirm: fc.boolean(), finish: fc.boolean() }), { minLength: 1, maxLength: 8 }),
        fc.boolean(),
        async (s, calls, withAlarm) => {
          const clock = fixedClock(0);
          const { box, store } = memoryStore(s);
          const created = new Set<string>();
          const limits = newKeyLimits(store, clock, (id) => s.schedule(Promise.resolve(created.has(id))), { concurrentLimit: LIMIT, dailyLimit: 100 });
          // What the callers actually hold, not what the object believes.
          const active = new Set<string>();
          const startedKeys: string[] = [];
          let maxActive = 0;
          const tasks: Promise<unknown>[] = calls.map(async (c, i) => {
            const runId = `r${i}`;
            const out = await limits.reserve(runId, c.key);
            if (out.kind !== "reserved") return;
            active.add(runId);
            maxActive = Math.max(maxActive, active.size);
            if (!c.confirm) return active.delete(runId); // crashed before writing the row: the lease must free it
            created.add(runId);
            const held = await limits.confirm(runId);
            if (!held) return active.delete(runId);
            if (c.key !== null) startedKeys.push(c.key);
            if (c.finish) {
              await limits.finish(runId);
              active.delete(runId);
            }
            return true;
          });
          if (withAlarm) {
            // The alarm fires at a scheduler-chosen moment, after the leases taken so far expire.
            tasks.push(
              s.schedule(Promise.resolve()).then(() => {
                clock.advance(RESERVE_LEASE_MS);
                return limits.alarm();
              }),
            );
          }
          await s.waitFor(Promise.all(tasks));
          const final = await limits.snapshot();
          expect(maxActive).toBeLessThanOrEqual(LIMIT);
          expect(new Set(startedKeys).size).toBe(startedKeys.length);
          expect(final.slots.length).toBeLessThanOrEqual(LIMIT);
          expect(box.saved ?? final).toEqual(final);
          const keyed = final.slots.map((x) => x.idempotencyKey).filter((k) => k !== null);
          expect(new Set(keyed).size).toBe(keyed.length);
          for (const [k, runId] of Object.entries(final.keys)) expect(calls[Number(runId.slice(1))]?.key).toBe(k);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("frees an unconfirmed reservation after its lease and adopts a written one", async () => {
    const clock = fixedClock(0);
    const saved: { s: LimitState | undefined } = { s: undefined };
    const store: LimitStore = { load: () => Promise.resolve(saved.s), save: (x) => Promise.resolve(void (saved.s = x)), setAlarm: () => Promise.resolve() };
    const limits = newKeyLimits(store, clock, (id) => Promise.resolve(id === "written"), { concurrentLimit: 2, dailyLimit: 10 });
    expect(await limits.reserve("lost", "k")).toEqual({ kind: "reserved" });
    expect(await limits.reserve("written", null)).toEqual({ kind: "reserved" });
    expect(await limits.reserve("third", null)).toEqual({ kind: "concurrent_limit", active: 2 });
    clock.advance(RESERVE_LEASE_MS);
    await limits.alarm();
    const after = await limits.snapshot();
    expect(after.slots.map((x) => [x.runId, x.status])).toEqual([["written", "running"]]);
    expect(after.keys).toEqual({});
    expect(await limits.confirm("lost")).toBe(false);
    expect(saved.s).toEqual(after);
  });

  // The alarm asks D1 before the row is written; the caller then writes it and confirms; the
  // stale "no row" answer must not free the now-running slot.
  it("ignores a store answer about a lease that has since changed", async () => {
    const clock = fixedClock(0);
    const store: LimitStore = { load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() };
    let answer: (exists: boolean) => void = () => undefined;
    const limits = newKeyLimits(store, clock, () => new Promise<boolean>((resolve) => (answer = resolve)), { concurrentLimit: 1, dailyLimit: 10 });
    await limits.reserve("a", null);
    clock.advance(RESERVE_LEASE_MS);
    const alarm = limits.alarm();
    await Promise.resolve();
    await Promise.resolve();
    expect(await limits.confirm("a")).toBe(true);
    answer(false);
    await alarm;
    expect((await limits.snapshot()).slots.map((x) => [x.runId, x.status])).toEqual([["a", "running"]]);
    expect(await limits.reserve("b", null)).toEqual({ kind: "concurrent_limit", active: 1 });
  });

  it("parses requests and answers in the protocol schema", async () => {
    const limits = newKeyLimits({ load: () => Promise.resolve(undefined), save: () => Promise.resolve(), setAlarm: () => Promise.resolve() }, fixedClock(0), () => Promise.resolve(false));
    expect(await handleLimitRequest(limits, { op: "nope" })).toBeNull();
    expect(await handleLimitRequest(limits, { op: "reserve", runId: "", idempotencyKey: null })).toBeNull();
    const answers = [
      await handleLimitRequest(limits, { op: "reserve", runId: "a", idempotencyKey: "k" }),
      await handleLimitRequest(limits, { op: "reserve", runId: "b", idempotencyKey: "k" }),
      await handleLimitRequest(limits, { op: "confirm", runId: "a" }),
      await handleLimitRequest(limits, { op: "finish", runId: "a" }),
      await handleLimitRequest(limits, { op: "release", runId: "a" }),
    ];
    expect(answers).toEqual([{ kind: "reserved" }, { kind: "duplicate", runId: "a" }, { kind: "confirmed", held: true }, { kind: "ok" }, { kind: "ok" }]);
    for (const a of answers) expect(LimitResponse.safeParse(a).success).toBe(true);
  });

  // MN-NT-3 under concurrent calls: notification admission shares the object's state with run
  // limits, so concurrent notify calls and run starts must neither over-admit nor clobber each other.
  it("never admits more than 5 urgent notifications an hour, interleaved with run starts", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.array(fc.record({ urgent: fc.boolean(), key: fc.option(fc.constantFrom("a", "b"), { nil: null }), run: fc.boolean() }), { minLength: 1, maxLength: 30 }), async (s, calls) => {
        const { box, store } = memoryStore(s);
        const limits = newKeyLimits(store, fixedClock(0), () => Promise.resolve(false), { concurrentLimit: 100, dailyLimit: 100 });
        const admitted: boolean[] = [];
        const ids = new Map<string, string>();
        let reserved = 0;
        const tasks = calls.map(async (c, i) => {
          if (c.run) {
            if ((await limits.reserve(`r${i}`, null)).kind === "reserved") reserved += 1;
            return;
          }
          const out = await limits.admitNotification(`n${i}`, c.key, c.urgent);
          if (out.kind === "new") admitted.push(c.urgent);
          if (out.kind !== "rate_limit" && c.key !== null) {
            // One id per dedupe key, whichever call won.
            expect(ids.get(c.key) ?? out.id).toBe(out.id);
            ids.set(c.key, out.id);
          }
        });
        await s.waitFor(Promise.all(tasks));
        expect(admitted.filter((u) => u).length).toBeLessThanOrEqual(5);
        expect(admitted.length).toBeLessThanOrEqual(20);
        // Neither kind of write lost the other's: the saved state has every admitted send and every slot.
        expect(box.saved?.notify.sent.length ?? 0).toBe(admitted.length);
        expect(box.saved?.slots.length ?? 0).toBe(reserved);
      }),
    );
  });
});
