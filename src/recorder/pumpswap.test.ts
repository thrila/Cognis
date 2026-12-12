import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { USDC_MINT, WSOL_MINT } from "../core/pool-picker.js";
import { sha256Bytes } from "../platform/hash.js";
import { canonicalPool, OTHER_POOL_BPS, pumpswapFeeBps, SOL_TIERS, tierFeeBps, USDC_TIERS } from "./pumpswap.js";
import { choosePools } from "./session.js";

// Real pools from CoinGecko's top Solana pools, 2026-12-11: the first is the pool its coin
// graduated into, the second a PumpSwap pool someone else created for another coin.
const CANONICAL = { address: "BMjsP7h1TerxAipU2sakiEw2T1NnriVhHYfSEK3CZ5Ds", baseMint: "4y9vKsAbgB4nZNQ8s2QxWm5BVN4hPexvhAFK56UPpump" };
const OTHER = { address: "Gz3BB2mXZnLnQMxKRWj6eUYi9EyY8NyYEf8Fx5dGSe4B", baseMint: "Hua2idSeCeFDRjergyvcpYB5ryx3P545gT4DWXbZQ6tH" };

const cap = (n: number) => ({ num: BigInt(Math.round(n * 1000)), den: 1000n });

describe("PumpSwap fee tiers (pump.fun/docs/fees, 2026-12-12)", () => {
  it("reads the SOL tiers at their edges: a bound belongs to the tier above it", () => {
    expect([0, 419.999, 420, 1469.999, 1470, 9820, 54029.999, 98239.999, 98240, 1e9].map((m) => tierFeeBps(SOL_TIERS, cap(m)))).toEqual([125, 125, 120, 120, 115, 95, 55, null, 30, 30]);
  });

  it("refuses the half-bps tiers instead of rounding them", () => {
    for (const m of [54030, 63860, 73681, 83500, 93330]) expect(tierFeeBps(SOL_TIERS, cap(m))).toBeNull();
  });

  it("reads the USDC tiers", () => {
    expect([58_999, 59_000, 899_999, 2_000_000, 11_500_000, 19_999_999, 20_000_000].map((m) => tierFeeBps(USDC_TIERS, cap(m)))).toEqual([125, 120, 105, 95, 53, 33, 30]);
  });

  it("never charges more as the market cap grows", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e8, noNaN: true }), fc.double({ min: 0, max: 1e8, noNaN: true }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        for (const tiers of [SOL_TIERS, USDC_TIERS]) {
          const f = (m: number) => tierFeeBps(tiers, cap(m));
          const x = f(lo);
          const y = f(hi);
          if (x !== null && y !== null) expect(y).toBeLessThanOrEqual(x);
        }
      }),
    );
  });

  it("refuses a negative or undefined market cap", () => {
    expect(tierFeeBps(SOL_TIERS, { num: -1n, den: 1n })).toBeNull();
    expect(tierFeeBps(SOL_TIERS, { num: 1n, den: 0n })).toBeNull();
  });
});

describe("which PumpSwap pool a coin graduated into", () => {
  it("derives the real canonical pool's address from its mint, and not the other pool's", async () => {
    expect(await canonicalPool(CANONICAL.baseMint, WSOL_MINT, sha256Bytes)).toBe(CANONICAL.address);
    expect(await canonicalPool(OTHER.baseMint, WSOL_MINT, sha256Bytes)).not.toBe(OTHER.address);
    expect(await canonicalPool("not a key", WSOL_MINT, sha256Bytes)).toBeNull();
  });

  it("charges a canonical pool its tier, another pool the flat 0.30%, and refuses what it cannot know", async () => {
    // 25,346 SOL of market cap: the 24,560–29,470 tier, 0.80%.
    expect(await pumpswapFeeBps({ ...CANONICAL, quoteMint: WSOL_MINT, marketCap: cap(25_346) }, sha256Bytes)).toBe(80);
    expect(await pumpswapFeeBps({ ...OTHER, quoteMint: WSOL_MINT, marketCap: cap(4_745) }, sha256Bytes)).toBe(OTHER_POOL_BPS);
    expect(await pumpswapFeeBps({ ...CANONICAL, quoteMint: WSOL_MINT, marketCap: null }, sha256Bytes)).toBeNull();
    // The canonical pool for a USDC pair is a different address, so this pool is "other" there.
    expect(await pumpswapFeeBps({ ...CANONICAL, quoteMint: USDC_MINT, marketCap: cap(1) }, sha256Bytes)).toBe(OTHER_POOL_BPS);
  });
});

describe("the pool picker takes PumpSwap pools at their scheduled fee", () => {
  const token = (id: string, address: string, decimals: number) => ({ id, type: "token", attributes: { address, symbol: id, decimals } });
  const pool = (address: string, baseId: string, fdv: string) => ({
    id: `solana_${address}`,
    type: "pool",
    attributes: {
      address,
      name: "X / SOL",
      base_token_price_usd: "0.001",
      quote_token_price_usd: "56",
      base_token_price_quote_token: "0.00002",
      reserve_in_usd: "500000",
      fdv_usd: fdv,
      volume_usd: { m5: "1", h1: "1", h24: "1" },
      transactions: { m5: { buys: 1, sells: 1 }, h1: { buys: 1, sells: 1 }, h24: { buys: 500, sells: 500 } },
    },
    relationships: { base_token: { data: { id: baseId } }, quote_token: { data: { id: "sol" } }, dex: { data: { id: "pumpswap" } } },
  });
  const page = {
    data: [pool(CANONICAL.address, "a", "1419376"), pool(OTHER.address, "b", "265720")],
    included: [token("a", CANONICAL.baseMint, 6), token("b", OTHER.baseMint, 6), token("sol", WSOL_MINT, 9)],
  };

  it("prices each pool by the schedule", async () => {
    const out = await choosePools({ get: (path) => Promise.resolve(path.endsWith("page=1") ? page : { data: [], included: [] }) }, 10n ** 12n, sha256Bytes);
    // 1,419,376 / 56 = 25,346 SOL: 0.80%. The other pool: 0.30% whatever its size.
    expect("pools" in out ? out.pools.map((p) => [p.pool, p.feeBps]) : out).toEqual([
      [CANONICAL.address, 80],
      [OTHER.address, 30],
    ]);
  });
});
