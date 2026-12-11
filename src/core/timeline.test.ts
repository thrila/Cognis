import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bar, one, P1, P2, settings, shockArb, strategy, tapeArb } from "../../test/fixtures.js";
import { runReplay, type RunInput } from "./engine.js";
import { buildReport } from "./report.js";
import { realFrame, type Shock } from "./scenario.js";
import { priceUsd, type TapeFrame } from "./tape.js";
import { fixed8, timeline } from "./timeline.js";

const START = 10_000_000_000n;
const inputOf = (frames: TapeFrame[], shocks: Shock[]): RunInput => ({ frames, shocks, strategy: strategy(), settings, startCash: START });

describe("fixed8", () => {
  it("is the fraction rounded down to 8 decimals, exactly", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 30n }), fc.bigInt({ min: 1n, max: 10n ** 20n }), (num, den) => {
        const [whole, frac] = fixed8({ num, den }).split(".");
        expect(frac?.length).toBe(8);
        expect(BigInt(`${whole ?? ""}${frac ?? ""}`)).toBe((num * 10n ** 8n) / den);
      }),
      { numRuns: 5_000 },
    );
    expect([fixed8({ num: 1n, den: 3n }), fixed8({ num: 5n, den: 1n }), fixed8({ num: 1n, den: 10n ** 9n })]).toEqual(["0.33333333", "5.00000000", "0.00000000"]);
  });
});

describe("run timeline", () => {
  it("prices every kept tick as the shocked world saw it, keeps the ends and every shock edge, and agrees with the report", () => {
    fc.assert(
      fc.property(tapeArb, fc.array(shockArb, { maxLength: 3 }), fc.integer({ min: 1, max: 50 }), (frames, shocks, maxPoints) => {
        const input = inputOf(frames, shocks);
        const run = runReplay(input);
        const t = timeline(input, run, maxPoints);
        const startOf = (s: Shock) => run.shockStarts[shocks.indexOf(s)] ?? null;
        const ticks = frames.map((f) => f.tick);
        const report = buildReport(input, run, null);

        expect(t.shocks.map((w) => w.startTick)).toEqual(report.shockReactions.map((r) => r.startTick));
        for (const w of t.shocks) if (w.startTick !== null) expect(w.endTick ?? -1).toBeGreaterThanOrEqual(w.startTick);

        for (const p of t.pools) {
          const kept = p.points.map((x) => x.tick);
          expect(kept).toEqual([...kept].sort((a, b) => a - b));
          expect(kept[0]).toBe(ticks[0]);
          expect(kept[kept.length - 1]).toBe(ticks[ticks.length - 1]);
          for (const w of t.shocks) for (const edge of [w.startTick, w.endTick]) if (edge !== null && ticks.includes(edge)) expect(kept).toContain(edge);
          expect(kept.length).toBeLessThanOrEqual(maxPoints + 1 + 2 * shocks.length);
          for (const x of p.points) {
            const i = ticks.indexOf(x.tick);
            const b = realFrame(frames, i, shocks, startOf)?.bars.find((y) => y.pool === p.pool);
            expect(b === undefined ? null : fixed8(priceUsd(b))).toBe(x.priceUsd);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("shows a rug pull's crash from its start to the end of the tape", () => {
    const frames: TapeFrame[] = Array.from({ length: 20 }, (_, t) => ({
      tick: t,
      solUsd: one,
      bars: [bar(P1, t, 1_000_000_000n, 1_000_000_000n), bar(P2, t, 1_000_000_000n, 1_000_000_000n)],
    }));
    const input = inputOf(frames, [{ kind: "rug_pull", pool: P1, start: { tick: 10 } }]);
    const t = timeline(input, runReplay(input));
    expect(t.shocks).toEqual([{ shock: 0, kind: "rug_pull", pools: [P1], startTick: 10, endTick: 19 }]);
    const p1 = t.pools.find((p) => p.pool === P1)?.points ?? [];
    const before = Number(p1.find((x) => x.tick === 9)?.priceUsd);
    const after = Number(p1.find((x) => x.tick === 10)?.priceUsd);
    expect(after).toBeLessThan(before / 10);
    expect(t.pools.find((p) => p.pool === P2)?.points.every((x) => x.priceUsd === p1[0]?.priceUsd)).toBe(true);
  });
});
