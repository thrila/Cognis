import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { fixedClock } from "../platform/clock.js";
import type { FoundToken } from "../platform/jupiter.js";
import type { Asset } from "../platform/phoenix.js";
import { AssetRepository } from "../repository/assets.js";
import { AssetList, AssetService, MAX_ASSETS } from "./assets.js";

const [U, OTHER] = ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb"];
const perp = (symbol: string, over: Partial<Asset> = {}): Asset => ({ symbol, name: `${symbol} name`, class: "crypto", maxLeverage: 10, open: true, logo: null, ...over });
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FAKE = "Bm57quFbjvQtRTWEGQScWkNBder4NTAeB7Z3nnSYFQPp";
const token = (mint: string, over: Partial<FoundToken> = {}): FoundToken => ({ mint, symbol: "BONK", name: "Bonk", icon: null, launchpad: null, verified: false, usd: 1, mcap: 2, liquidity: 3, change24h: 4, ...over });
const Listed = z.object({ assets: z.array(z.object({ ref: z.string(), symbol: z.string(), name: z.string() })) });

let db: TestDb;
let perps: Asset[];
let tokens: FoundToken[];
let down = false;
let s: AssetService;
const clock = fixedClock(1_800_000_000_000);
beforeEach(async () => {
  db = sqliteDb();
  down = false;
  perps = [perp("SOL"), perp("NVDA", { name: "NVIDIA Corporation", class: "equities" }), perp("SOLV")];
  tokens = [token(BONK, { verified: true }), token(FAKE)];
  for (const u of [U, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  const phoenix = { depth: (symbol: string) => (down ? Promise.reject(new Error("down")) : Promise.resolve({ symbol, mid: 60.375, spreadBps: 1.6563, bands: [{ bps: 10, bidUsd: 300.4, askUsd: 100.2, imbalance: 0.49975 }, { bps: 25, bidUsd: 0, askUsd: 0, imbalance: null }], openInterestUsd: 5.5, fundingEightHourPct: 0.0096958, dayVolumeUsd: 9.6 })), assets: () => (down ? Promise.reject(new Error("down")) : Promise.resolve(perps)) };
  s = new AssetService({ repo: new AssetRepository(db), phoenix, tokens: (q) => (down ? Promise.reject(new Error("down")) : Promise.resolve(tokens.filter((t) => q === "" || t.mint === q || t.name.toLowerCase().includes(q.toLowerCase())))), traded: () => Promise.resolve(new Set(["SOL"])), clock }, new AssetList(phoenix, clock));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});
const refs = async (user: string): Promise<string[]> => {
  const r = await s.mine(user);
  return r.ok ? Listed.parse(r.value).assets.map((a) => a.ref) : [];
};

describe("assets", () => {
  it("finds markets by symbol first, then by name, and says which a strategy can trade", async () => {
    const find = async (query: string) => {
      const r = await s.browse(U, { kind: "perp", query });
      return r.ok ? Listed.parse(r.value).assets.map((a) => a.symbol) : null;
    };
    expect([await find("sol"), await find("nvidia"), await find(""), await find("zzz")]).toEqual([["SOL", "SOLV"], ["NVDA"], ["NVDA", "SOL", "SOLV"], []]);
    expect(await s.browse(U, { kind: "perp", query: "SOL" })).toMatchObject({ ok: true, value: { assets: [{ ref: "SOL", in_strategies: true, mine: false }, { ref: "SOLV", in_strategies: false }], classes: ["crypto", "equities"] } });
    expect(await s.browse(U, { kind: "perp", query: "", class: "equities" })).toMatchObject({ ok: true, value: { total: 1 } });
  });
  it("MN-AS-1: keeps the feed's name, tells two tokens of one name apart, and refuses what no feed knows", async () => {
    expect((await s.add(U, { kind: "token", ref: FAKE })).ok).toBe(true);
    expect((await s.add(U, { kind: "perp", ref: "SOL" })).ok).toBe(true);
    expect(await s.browse(U, { kind: "token", query: "bonk" })).toMatchObject({ ok: true, value: { assets: [{ ref: BONK, mine: false, verified: true }, { ref: FAKE, mine: true, verified: false }] } });
    expect(await s.add(U, { kind: "perp", ref: "NOPE" })).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await s.add(U, { kind: "token", ref: "So11111111111111111111111111111111111111112" })).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
  it("MN-AS-1: adds the token at that address, even when the search lists another first", async () => {
    const lying = new AssetService({ repo: new AssetRepository(db), phoenix: { assets: () => Promise.resolve([]), depth: () => Promise.reject(new Error("down")) }, tokens: () => Promise.resolve([token(FAKE, { name: "Fake" }), token(BONK, { name: "Real" })]), traded: () => Promise.resolve(new Set()), clock }, new AssetList({ assets: () => Promise.resolve([]) }, clock));
    await lying.add(U, { kind: "token", ref: BONK });
    expect(await lying.mine(U)).toMatchObject({ ok: true, value: { assets: [{ ref: BONK, name: "Real" }] } });
  });
  // Invariant: after any adds and removals by two people, each sees exactly what they added and did not remove.
  it("MN-AS-2: keeps each person's list to themselves", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(fc.constantFrom(U, OTHER), fc.boolean(), fc.constantFrom("SOL", "NVDA", "SOLV")), { maxLength: 25 }), async (steps) => {
        await db.prepare("DELETE FROM assets").bind().run();
        const want = new Map([[U, new Set<string>()], [OTHER, new Set<string>()]]);
        for (const [user, add, ref] of steps) {
          expect((await (add ? s.add(user, { kind: "perp", ref }) : s.remove(user, { kind: "perp", ref }))).ok).toBe(true);
          if (add) want.get(user)?.add(ref);
          else want.get(user)?.delete(ref);
        }
        for (const [user, set] of want) expect((await refs(user)).sort()).toEqual([...set].sort());
      }),
      { numRuns: 40 },
    );
  });
  it("stops at the limit, and lets one already there be added again", async () => {
    perps = Array.from({ length: MAX_ASSETS + 1 }, (_, i) => perp(`A${String(i)}`));
    for (let i = 0; i < MAX_ASSETS; i += 1) await s.add(U, { kind: "perp", ref: `A${String(i)}` });
    expect(await s.add(U, { kind: "perp", ref: `A${String(MAX_ASSETS)}` })).toMatchObject({ ok: false, error: { code: "limit_reached" } });
    expect((await s.add(U, { kind: "perp", ref: "A0" })).ok).toBe(true);
    expect((await refs(U)).length).toBe(MAX_ASSETS);
  });
  it("gives a market's order book as sums, and only for a market it knows", async () => {
    expect(await s.depth("SOL")).toMatchObject({ ok: true, value: { symbol: "SOL", spread_bps: 1.66, near: [{ within_pct: 0.1, bid_usd: 300, ask_usd: 100, imbalance: 0.5 }, { within_pct: 0.25, imbalance: null }], funding_8h_pct: 0.0097 } });
    expect(await s.depth("NOPE")).toMatchObject({ ok: false, error: { code: "not_found", path: "symbol" } });
  });
  it("uses the last list when Phoenix is down, and says so when there is none", async () => {
    await s.browse(U, { kind: "perp", query: "" });
    down = true;
    clock.advance(11 * 60_000);
    expect(await s.browse(U, { kind: "perp", query: "" })).toMatchObject({ ok: true, value: { total: 3 } });
    expect(await s.browse(U, { kind: "token", query: "" })).toMatchObject({ ok: false, error: { code: "internal", message: "the asset list did not answer" } });
  });
});
