import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Pool } from "../api/schemas.js";
import { poolsOf } from "./pools.js";

const pool = (base_symbol: string | null, quote_symbol: string | null, liquidity_usd = "1"): Pool => ({ pool: "p", tape: "t", tick: 0, price_usd: "1", liquidity_usd, volume_1h_usd: "0", volume_24h_usd: "0", buys: 0, sells: 0, fee_bps: 25, stale_ticks: 0, base_symbol, quote_symbol, dex: null });
const name = fc.option(fc.constantFrom("SOL", "WSOL", "bonk", "$WIF", "USDC", ""));

describe("an asset's pools", () => {
  // Every pool shown holds the asset, none that does is left out, and a nameless pool never matches.
  it("finds the pools that hold it, deepest first", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(name, name, fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER })), { maxLength: 20 }), (list) => {
        const pools = list.map(([b, q, l]) => pool(b, q, String(l)));
        const got = poolsOf(pools, "SOL");
        expect(got).toHaveLength(list.filter(([b, q]) => [b, q].some((s) => s === "SOL" || s === "WSOL")).length);
        expect(got.map((p) => Number(p.liquidity_usd))).toEqual(got.map((p) => Number(p.liquidity_usd)).sort((a, b) => b - a));
      }),
    );
    expect(poolsOf([pool("$WIF", "WSOL"), pool(null, null), pool("", "")], "WIF")).toHaveLength(1);
    expect(poolsOf([pool(null, ""), pool("", null)], "")).toEqual([]);
  });
});
