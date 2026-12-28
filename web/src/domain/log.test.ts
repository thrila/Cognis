import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LogStep } from "../api/schemas.js";
import { endOf, groupsOf, writerOf } from "./log.js";

const made = (over: Partial<LogStep>): LogStep => ({ kind: "note", name: "n", text: "", symbol: null, bar: null, thread: null, signals: [], values: {}, at: 0, ...over });
const step = fc.record({ at: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), thread: fc.option(fc.constantFrom("a", "b", "c")), kind: fc.constantFrom("signal", "decision", "order", "fill", "track", "limit", "note") }).map(made);

describe("a strategy's log", () => {
  // Nothing is lost or doubled, a thread is one group, and time only goes forward inside it.
  it("groups every step once, by its trade", () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 60 }), (list) => {
        const steps = list.map((s, id) => ({ ...s, id }));
        const groups = groupsOf(steps);
        expect(groups.flatMap((g) => g.steps.map((s) => s.id)).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(steps.map((s) => s.id));
        const threads = groups.flatMap((g) => (g.thread === null ? [] : [g.thread]));
        expect(new Set(threads).size).toBe(threads.length);
        for (const g of groups) {
          expect(g.steps.every((s) => s.thread === g.thread)).toBe(true);
          expect(g.steps.map((s) => s.at)).toEqual(g.steps.map((s) => s.at).sort((a, b) => a - b));
        }
        const ends = groups.map((g) => g.steps.at(-1)?.at ?? 0);
        expect(ends).toEqual([...ends].sort((a, b) => b - a));
      }),
    );
  });
  it("says what became of it", () => {
    const end = (...steps: Partial<LogStep>[]) => endOf({ key: "k", thread: "k", steps: steps.map(made) });
    const opened = { kind: "fill" as const, name: "opened" };
    expect(end({ kind: "signal" }, opened)).toEqual({ text: "Open now", good: null });
    expect(end(opened, { kind: "fill", name: "closed", values: { pnl: -2 } })).toEqual({ text: "Closed down", good: false });
    expect(end({ kind: "decision", name: "skip" })).toEqual({ text: "No trade", good: null });
    expect(end({ kind: "decision", name: "open long" })).toEqual({ text: "Asked to trade", good: null });
  });
  it("tells an agent's words from Cognis's", () => {
    expect([made({ by: "agent: cognis" }), made({ by: "cognis" }), made({})].map(writerOf)).toEqual(["cognis", null, null]);
  });
});
