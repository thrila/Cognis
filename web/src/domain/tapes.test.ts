import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dexLabel, isSynthetic, missingSeconds, pairLabel, poolPage, poolStatus, tapeLength } from "./tapes.js";

// Invariants: a tape's length text adds back up to (last tick + 1) x tick seconds; a pool on a
// finished tape never reads as fresh or stale; only a recording tape shows staleness.

const parse = (text: string): number => {
  let total = 0;
  for (const [, n, unit] of text.matchAll(/(\d+) (h|min|s)\b/g)) total += Number(n) * (unit === "h" ? 3600 : unit === "min" ? 60 : 1);
  return total;
};

describe("tape length", () => {
  it("adds back up to the frames it holds, to the minute once it passes an hour", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), fc.integer({ min: 1, max: 3600 }), (last, tick) => {
        const total = (last + 1) * tick;
        const got = parse(tapeLength(last, tick));
        if (total >= 3600) expect(got).toBe(total - (total % 60));
        else expect(got).toBe(total);
      }),
    );
  });

  it("reads the recorded tape from 12 Dec as 2 h 28 min", () => {
    expect(tapeLength(8928, 1)).toBe("2 h 28 min");
    expect(tapeLength(599, 1)).toBe("10 min");
    expect(tapeLength(null, 1)).toBe("no frames yet");
  });
});

describe("pool status", () => {
  it("is ended on any finished tape and fresh or stale only while recording", () => {
    fc.assert(
      fc.property(fc.constantFrom("recording" as const, "done" as const, null), fc.maxSafeNat(), fc.integer({ min: 1, max: 60 }), (status, stale, tick) => {
        const got = poolStatus(status, stale, tick);
        if (status !== "recording") expect(got).toEqual({ kind: "ended" });
        else if (stale === 0) expect(got).toEqual({ kind: "fresh" });
        else expect(got).toEqual({ kind: "stale", seconds: stale * tick });
      }),
    );
  });
});

describe("synthetic tapes and pool links", () => {
  it("treats a start at or before time 0 as generated, not recorded", () => {
    fc.assert(fc.property(fc.maxSafeInteger(), (t) => { expect(isSynthetic(t)).toBe(t <= 0); }));
    expect(isSynthetic(0)).toBe(true);
    expect(isSynthetic(1797071079382)).toBe(false);
  });

  it("links a pool address to its GeckoTerminal page", () => {
    expect(poolPage("A8VhhAW1csun1CSdoeRYH8giZu8ZU8h4Swdj9cbjVGuP")).toBe("https://www.geckoterminal.com/solana/pools/A8VhhAW1csun1CSdoeRYH8giZu8ZU8h4Swdj9cbjVGuP");
  });
});

describe("missing seconds", () => {
  it("is the run's wall-clock seconds less the seconds its frames cover, never negative", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 31 - 1 }).map((n) => n * 1000), fc.integer({ min: 0, max: 10_000_000 }), fc.integer({ min: -1, max: 10_000_000 }), (start, ranSeconds, last) => {
        const lastTick = last < 0 ? null : last;
        const covered = lastTick === null ? 0 : lastTick + 1;
        expect(missingSeconds(start, start + ranSeconds * 1000, lastTick, 1)).toBe(Math.max(0, ranSeconds - covered));
        expect(missingSeconds(start, null, lastTick, 1)).toBe(0);
        expect(missingSeconds(0, ranSeconds * 1000, lastTick, 1)).toBe(0);
      }),
    );
  });

  it("finds the 11 h the 12 Dec tape ran without storing frames", () => {
    expect(missingSeconds(1797071079382, 1797120617479, 8928, 1)).toBe(40609);
  });
});

describe("pool names", () => {
  it("label a pair only when both symbols were stored, base first", () => {
    const sym = fc.option(fc.string({ minLength: 1, maxLength: 100 }), { nil: null });
    fc.assert(
      fc.property(sym, sym, (base, quote) => {
        const got = pairLabel({ base_symbol: base, quote_symbol: quote });
        expect(got).toBe(base === null || quote === null ? null : `${base} / ${quote}`);
      }),
    );
  });

  it("names the DEXes the recorder takes and passes any other id through", () => {
    expect([dexLabel("pumpswap"), dexLabel("raydium"), dexLabel("orca"), dexLabel(null)]).toEqual(["PumpSwap", "Raydium", "orca", null]);
  });
});
