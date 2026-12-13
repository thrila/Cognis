import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CPMM_DEXES, MAX_POOLS, MIN_RESERVE_USD, monthlyTenthsOf, nameOf, pickPools, USDC_MINT, WSOL_MINT, type Candidate } from "./pool-picker.js";

const candidateArb: fc.Arbitrary<Candidate> = fc.record({
  address: fc.stringMatching(/^[1-9A-HJ-NP-Za-km-z]{32}$/),
  dex: fc.constantFrom("raydium", "pumpswap", "orca", "meteora-dlmm", "raydium-clmm"),
  // Symbols as CoinGecko may send them: usually short, sometimes empty or far too long.
  baseSymbol: fc.oneof(fc.string({ minLength: 1, maxLength: 12 }), fc.constant(""), fc.string({ minLength: 101, maxLength: 140 })),
  quoteSymbol: fc.constantFrom("SOL", "USDC", ""),
  baseMint: fc.constantFrom("A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", WSOL_MINT),
  quoteMint: fc.constantFrom(WSOL_MINT, WSOL_MINT, USDC_MINT, "Other"),
  baseDecimals: fc.integer({ min: 0, max: 9 }),
  quoteDecimals: fc.constantFrom(6, 9),
  reserveUsd: fc.integer({ min: 0, max: 5_000_000 }),
  trades24h: fc.integer({ min: 0, max: 200_000 }),
  feeBps: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
});

const eligible = (c: Candidate): boolean =>
  Object.hasOwn(CPMM_DEXES, c.dex) &&
  (c.feeBps ?? CPMM_DEXES[c.dex] ?? null) !== null &&
  (c.quoteMint === WSOL_MINT || c.quoteMint === USDC_MINT) &&
  c.baseMint !== c.quoteMint &&
  c.reserveUsd >= MIN_RESERVE_USD &&
  c.trades24h > 0;

describe("pool picker", () => {
  it("picks only eligible pools, within the budget, one per base token, with a SOL pool first", () => {
    fc.assert(
      fc.property(fc.array(candidateArb, { maxLength: 60 }), fc.bigInt({ min: 0n, max: 10n ** 9n }), (cands, budget) => {
        const r = pickPools(cands, budget);
        if (r.kind === "no_sol_pool") {
          // Only when no eligible SOL pool fits the budget on its own.
          expect(cands.some((c) => eligible(c) && c.quoteMint === WSOL_MINT && monthlyTenthsOf(c.trades24h) <= budget)).toBe(false);
          return;
        }
        expect(r.pools.length).toBeGreaterThan(0);
        expect(r.pools.length).toBeLessThanOrEqual(MAX_POOLS);
        expect(r.pools[0]?.quoteIsSol).toBe(true);
        expect(r.monthlyTenths).toBe(r.pools.reduce((s, p) => s + p.monthlyTenths, 0n));
        expect(r.monthlyTenths <= budget).toBe(true);
        const chosen = r.pools.map((p) => cands.find((c) => c.address === p.address));
        expect(chosen.every((c) => c !== undefined && eligible(c))).toBe(true);
        expect(new Set(chosen.map((c) => c?.baseMint)).size).toBe(r.pools.length);
        expect(new Set(r.pools.map((p) => p.address)).size).toBe(r.pools.length);
        // MN-TR-8: each pool carries its own candidate's name, or none when a part could not be stored.
        r.pools.forEach((p, i) => {
          const c = chosen[i];
          const fits = (s: string): boolean => s.length > 0 && s.length <= 100;
          expect(p.name).toEqual(c !== undefined && fits(c.baseSymbol) && fits(c.quoteSymbol) && fits(c.dex) ? { base: c.baseSymbol, quote: c.quoteSymbol, dex: c.dex } : null);
        });
      }),
      { numRuns: 2_000 },
    );
  });

  it("gives the same tape whatever order the API lists the pools in", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(candidateArb, { maxLength: 40, selector: (c) => c.address }).chain((cs) => fc.tuple(fc.constant(cs), fc.shuffledSubarray(cs, { minLength: cs.length }))),
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        ([a, b], budget) => {
          expect(pickPools(b, budget)).toEqual(pickPools(a, budget));
        },
      ),
    );
  });

  it("fills up to ten pools when enough fit, busiest first", () => {
    const cands: Candidate[] = Array.from({ length: 14 }, (_, i) => ({
      address: `Pool${String(i).padStart(2, "0")}`,
      dex: "raydium",
      baseSymbol: `T${String(i)}`,
      quoteSymbol: i % 2 === 0 ? "SOL" : "USDC",
      baseMint: `M${String(i)}`,
      quoteMint: i % 2 === 0 ? WSOL_MINT : USDC_MINT,
      baseDecimals: 6,
      quoteDecimals: 9,
      reserveUsd: 1_000_000,
      trades24h: 1_000 + i,
      feeBps: null,
    }));
    const r = pickPools(cands, 10n ** 12n);
    expect(r.kind === "picked" ? r.pools.map((p) => p.address) : r).toEqual(["Pool12", "Pool13", "Pool11", "Pool10", "Pool09", "Pool08", "Pool07", "Pool06", "Pool05", "Pool04"]);
    expect(r.kind === "picked" && r.pools.every((p) => p.feeBps === 25)).toBe(true);
    expect(r.kind === "picked" && r.short).toBe(false);
  });
});

describe("pool names (MN-TR-8)", () => {
  it("keeps a name whose parts are 1 to 100 characters and drops one that is not", () => {
    const n = (base: string) => nameOf({ baseSymbol: base, quoteSymbol: "SOL", dex: "pumpswap" });
    expect(n("A".repeat(100))).toEqual({ base: "A".repeat(100), quote: "SOL", dex: "pumpswap" });
    expect(n("A".repeat(101))).toBeNull();
    expect(n("A")).toEqual({ base: "A", quote: "SOL", dex: "pumpswap" });
    expect(n("")).toBeNull();
  });
});
