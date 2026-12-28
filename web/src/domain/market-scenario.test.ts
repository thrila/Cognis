import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MARKET_PRESETS, parseMarketScenario } from "../../../src/core/market-scenario.js";
import { draftOf, EVENT_TYPES, EVENTS, newEvent, showField, sketchOf, toWire, type Draft } from "./market-scenario.js";

const event = fc.tuple(fc.constantFrom(...EVENT_TYPES), fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 4, maxLength: 4 }), fc.oneof(fc.record({ after_first_trade: fc.integer({ min: 0, max: 50 }) }), fc.record({ at_pct: fc.integer({ min: 0, max: 100 }) })));
const draft = fc.record({ name: fc.string({ maxLength: 80 }), events: fc.array(event, { minLength: 1, maxLength: 6 }) }).map(
  (d): Draft => ({
    name: d.name,
    events: d.events.map(([type, at, when], key) => ({ ...newEvent(key, type), when, numbers: Object.fromEntries(EVENTS[type].fields.map((f, i) => [f.name, f.min + Math.round(((at[i] ?? 0) * (f.max - f.min)) / f.step) * f.step])) })),
  }),
);

describe("the scenario builder", () => {
  // Whatever the sliders can be set to, the server takes it, and it comes back the same.
  it("only makes scenarios the server can read", () => {
    fc.assert(
      fc.property(draft, (d) => {
        const r = parseMarketScenario(toWire(d));
        if (!r.ok) throw new Error(JSON.stringify(r.issues));
        const again = draftOf(r.scenario);
        expect(again?.events).toEqual(d.events);
        const { line } = sketchOf(d);
        expect(line.every((v) => Number.isFinite(v))).toBe(true);
      }),
    );
  });
  it("opens every ready-made one, and leaves alone what it could not save whole", () => {
    for (const s of Object.values(MARKET_PRESETS)) expect(draftOf(s)?.events).toHaveLength(s.events.length);
    expect(draftOf({ name: "x", events: [], prices: [{ symbol: "SOL", bars: [[1, 1, 1, 1]] }] })).toBeNull();
    expect(draftOf({ name: "x", events: [{ type: "gap", when: { at_pct: 1 }, pct: 1, symbols: ["SOL"] }] })).toBeNull();
    expect(draftOf({ name: "x", events: [{ type: "gap", when: { bar: 1 }, pct: 1 }] })).toBeNull();
    expect(draftOf("x")).toBeNull();
  });
  it("draws a crash as a fall", () => {
    const { line } = sketchOf(draftOf(MARKET_PRESETS["flash_crash"]));
    expect(Math.min(...line)).toBeLessThan(0.9);
    expect(sketchOf(null).line.every((v) => v > 0.95 && v < 1.05)).toBe(true);
    expect(showField(EVENTS.costs.fields[0] ?? EVENTS.gap.fields[0] ?? { name: "", label: "", min: 0, max: 0, step: 1, value: 0, unit: "%" }, 30)).toBe("0.30% worse");
  });
});
