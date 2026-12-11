import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseScenario } from "../src/core/scenario.js";
import { commit, historyOf, issuesOf, moveTo, newShock, redo, resize, SHOCK_KINDS, tickAt, toWire, undo, windowOf, type Draft, type DraftShock, type Span } from "../web/src/domain/scenario.js";

// The web scenario builder against the server's own parser: a draft the builder calls clean
// must save, and one the server refuses must not look clean in the builder.

const POOLS = ["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"];

const spanArb: fc.Arbitrary<Span> = fc.record({ first: fc.integer({ min: 0, max: 1000 }), len: fc.integer({ min: 1, max: 5000 }) }).map(({ first, len }) => ({ first, last: first + len - 1 }));

const shockArb = (span: Span, key: number): fc.Arbitrary<DraftShock> =>
  fc
    .record({
      kind: fc.constantFrom(...SHOCK_KINDS),
      pool: fc.constantFrom(...POOLS),
      extra: fc.subarray(POOLS),
      tick: fc.integer({ min: span.first - 50, max: span.last + 50 }),
      trigger: fc.boolean(),
      duration: fc.integer({ min: -5, max: 100_000 }),
      drainPct: fc.double({ min: -10, max: 120, noNaN: true }),
      rampTicks: fc.integer({ min: 0, max: 200 }),
      movePct: fc.double({ min: -150, max: 1200, noNaN: true }),
      ticksDown: fc.integer({ min: 0, max: 200 }),
      recoveryPct: fc.double({ min: -10, max: 120, noNaN: true }),
      multiplier: fc.double({ min: 0, max: 1200, noNaN: true }),
    })
    .map((r) => {
      const s = newShock(key, r.kind, r.pool, r.tick, span);
      const pools = r.kind === "stale_feed" ? [...new Set([r.pool, ...r.extra])] : [r.pool];
      const start = r.trigger ? { at: "first_position" as const, delay: Math.max(0, r.tick - span.first) } : s.start;
      return { ...s, pools, start, duration: r.duration, drainPct: r.drainPct, rampTicks: r.rampTicks, movePct: r.movePct, ticksDown: r.ticksDown, recoveryPct: r.recoveryPct, multiplier: r.multiplier };
    });

const draftArb: fc.Arbitrary<Draft> = spanArb.chain((span) =>
  fc.record({
    name: fc.oneof(fc.constant(""), fc.constant("  "), fc.string({ minLength: 1, maxLength: 90 })),
    shocks: fc.integer({ min: 0, max: 22 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => shockArb(span, i)))),
  }),
);

describe("web scenario builder", () => {
  it("a draft with no issues is accepted by the server's parser", () => {
    fc.assert(
      fc.property(draftArb, (d) => {
        if (issuesOf(d).length > 0) return;
        const r = parseScenario(toWire(d));
        expect(r.ok ? [] : r.issues).toEqual([]);
      }),
      { numRuns: 3000 },
    );
  });

  it("a draft the server refuses always shows an issue in the builder", () => {
    fc.assert(
      fc.property(draftArb, (d) => {
        if (parseScenario(toWire(d)).ok) return;
        expect(issuesOf(d).length).toBeGreaterThan(0);
      }),
      { numRuns: 3000 },
    );
  });

  it("a new, moved or resized shock always stays inside the tape and is valid", () => {
    fc.assert(
      fc.property(spanArb, fc.constantFrom(...SHOCK_KINDS), fc.integer({ min: -10_000, max: 10_000 }), fc.integer({ min: -10_000, max: 10_000 }), (span, kind, tick, duration) => {
        const moved = moveTo(newShock(1, kind, POOLS[0] ?? "", 0, span), tick, span);
        expect(windowOf(moved, span).to).toBeLessThanOrEqual(span.last);
        const s = resize(moved, duration, span);
        const w = windowOf(s, span);
        expect(w.from).toBeGreaterThanOrEqual(span.first);
        expect(w.to).toBeLessThanOrEqual(span.last);
        expect(issuesOf({ name: "x", shocks: [s] })).toEqual([]);
        expect(parseScenario(toWire({ name: "x", shocks: [s] })).ok).toBe(true);
      }),
    );
  });

  it("each problem with a shock names the field to mark", () => {
    const span = { first: 0, last: 599 };
    const base = newShock(7, "price_wick", POOLS[0] ?? "", 100, span);
    const at = (s: DraftShock): (string | null)[] => issuesOf({ name: "x", shocks: [s] }).map((i) => i.field);
    expect(at({ ...base, ticksDown: base.duration + 1 })).toEqual(["ticksDown"]);
    expect(at({ ...base, movePct: -100 })).toEqual(["movePct"]);
    expect(at({ ...base, kind: "fake_volume", multiplier: 0.5 })).toEqual(["multiplier"]);
    expect(at({ ...base, kind: "stale_feed", pools: [] })).toEqual(["pools"]);
    expect(at({ ...base, duration: 0 })).toEqual(["duration", "ticksDown"]);
  });

  it("tickAt maps the lane's width onto the tape's ticks", () => {
    const span = { first: 10, last: 109 };
    expect(tickAt(0, 500, span)).toBe(10);
    expect(tickAt(250, 500, span)).toBe(60);
    expect(tickAt(500, 500, span)).toBe(109);
    expect(tickAt(-20, 500, span)).toBe(10);
    expect(tickAt(5, 0, span)).toBe(10);
  });

  it("undo then redo gets back to the same state; a new change clears redo", () => {
    fc.assert(
      fc.property(fc.array(fc.integer(), { minLength: 1, maxLength: 30 }), fc.integer({ min: 0, max: 40 }), (values, back) => {
        let h = historyOf(-1);
        for (const v of values) h = commit(h, v);
        const top = h.present;
        let u = h;
        for (let i = 0; i < back; i += 1) u = undo(u);
        let r = u;
        for (let i = 0; i < back; i += 1) r = redo(r);
        expect(r.present).toBe(top);
        expect(commit(u, 999).future).toEqual([]);
      }),
    );
  });
});
