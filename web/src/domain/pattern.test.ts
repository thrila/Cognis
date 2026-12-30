import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Pattern } from "../../../src/core/pattern.js";
import { draftOf, partsOf, PATTERNS, patternWire } from "./pattern.js";

describe("choosing a pattern", () => {
  it("starts every kind with something the server takes", () => {
    for (const p of PATTERNS) {
      const w = patternWire({ ...draftOf(p.kind), level: "1,234.5" });
      expect(Pattern.safeParse(w).success, p.kind).toBe(true);
    }
    expect(patternWire({ ...draftOf("price"), level: "1,234.5" })).toEqual({ kind: "price", side: "up", level: 1234.5 });
  });
  // Whatever the sliders say, what is sent is what the server reads back, or nothing is sent.
  it("sends only what the server takes, whatever is chosen", () => {
    const draft = fc.constantFrom(...PATTERNS).chain((p) =>
      fc.record({
        kind: fc.constant(p.kind),
        side: fc.constantFrom("up" as const, ...p.sides),
        numbers: fc.tuple(...p.numbers.map((n) => fc.integer({ min: 0, max: Math.round((n.max - n.min) / n.step) }).map((k): [string, number] => [n.name, n.min + k * n.step]))).map((all) => Object.fromEntries(all)),
        level: fc.oneof(fc.double({ noNaN: true }).map(String), fc.string(), fc.constantFrom("", "0", "-1", "150", "1e9", "1e10")),
      }),
    );
    fc.assert(
      fc.property(draft, (d) => {
        const w = patternWire(d);
        if (w === null) expect(["price", "trend_cross"]).toContain(d.kind);
        else expect(Pattern.parse(w)).toEqual(w);
      }),
      { numRuns: 1000 },
    );
    expect(patternWire({ ...draftOf("trend_cross"), numbers: { fast: 50, slow: 50 } })).toBeNull();
    expect(partsOf("squeeze").sides).toEqual([]);
  });
});
