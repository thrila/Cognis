import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { together } from "./together.js";

describe("asking together", () => {
  // Against the plain rule: an answer is shared only with the same person, for less than a second, and never past a change.
  it("shares an answer with the same person for a moment, and never past a change", async () => {
    const step = fc.oneof(fc.record({ who: fc.constantFrom("a", "b"), wait: fc.integer({ min: 0, max: 1_500 }) }), fc.constant("changed" as const));
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
        let at = 0;
        let asked = 0;
        const t = together<string>(1_000, () => at);
        let last: { who: string; at: number; n: number } | null = null;
        for (const s of steps) {
          if (s === "changed") {
            t.forget();
            last = null;
            continue;
          }
          at += s.wait;
          if (last === null || last.who !== s.who || at - last.at >= 1_000) last = { who: s.who, at, n: asked + 1 };
          const got = await t.ask(s.who, () => Promise.resolve(`${s.who} ${String((asked += 1))}`));
          expect(got).toBe(`${s.who} ${String(last.n)}`);
        }
      }),
    );
  });
  it("asks again from exactly the time it lasts", async () => {
    let at = 0;
    let asked = 0;
    const t = together<number>(1_000, () => at);
    const ask = () => t.ask("a", () => Promise.resolve((asked += 1)));
    expect(await ask()).toBe(1);
    at = 999;
    expect(await ask()).toBe(1);
    at = 1_000;
    expect(await ask()).toBe(2);
  });
});
