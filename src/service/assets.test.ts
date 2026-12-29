import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { fixedClock } from "../platform/clock.js";
import type { FoundToken } from "../platform/jupiter.js";
import type { Asset, Price } from "../platform/phoenix.js";
import { AssetRepository } from "../repository/assets.js";
import { AssetInput, AssetList, AssetService, BrowseInput, inOrder, MAX_ASSETS, PRICE_OLD_MS } from "./assets.js";

const [U, OTHER] = ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb"];
const perp = (symbol: string, over: Partial<Asset> = {}): Asset => ({ symbol, name: `${symbol} name`, class: "crypto", maxLeverage: 10, open: true, logo: null, ...over });
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FAKE = "Bm57quFbjvQtRTWEGQScWkNBder4NTAeB7Z3nnSYFQPp";
const token = (mint: string, over: Partial<FoundToken> = {}): FoundToken => ({ mint, symbol: "BONK", name: "Bonk", icon: null, launchpad: null, verified: false, usd: 1, mcap: 2, liquidity: 3, change24h: 4, ...over });
const Listed = z.object({ assets: z.array(z.object({ ref: z.string(), symbol: z.string(), name: z.string() })) });

let db: TestDb;
let perps: Asset[];
let prices: Price[];
let noPrices = false;
let asked = 0;
let listed = 0;
let tokens: FoundToken[];
let down = false;
let s: AssetService;
const clock = fixedClock(1_800_000_000_000);
beforeEach(async () => {
  db = sqliteDb();
  down = false;
  noPrices = false;
  asked = 0;
  listed = 0;
  prices = [{ symbol: "SOL", usd: 59.33, change24hPct: 0.4, dayVolumeUsd: 1 }, { symbol: "SOLV", usd: 2, change24hPct: null, dayVolumeUsd: 9 }];
  perps = [perp("SOL"), perp("NVDA", { name: "NVIDIA Corporation", class: "equities" }), perp("SOLV")];
  tokens = [token(BONK, { verified: true }), token(FAKE)];
  for (const u of [U, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  const phoenix = { depth: (symbol: string) => (down ? Promise.reject(new Error("down")) : Promise.resolve({ symbol, mid: 60.375, spreadBps: 1.6563, bands: [{ bps: 10, bidUsd: 300.4, askUsd: 100.2, imbalance: 0.49975 }, { bps: 25, bidUsd: 0, askUsd: 0, imbalance: null }], openInterestUsd: 5.5, fundingEightHourPct: 0.0096958, dayVolumeUsd: 9.6 })), assets: () => ((listed += 1), down ? Promise.reject(new Error("down")) : Promise.resolve(perps)), prices: () => ((asked += 1), down || noPrices ? Promise.reject(new Error("down")) : Promise.resolve(prices)) };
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
    expect([await find("sol"), await find("nvidia"), await find(""), await find("zzz")]).toEqual([["SOL", "SOLV"], ["NVDA"], ["SOL", "SOLV", "NVDA"], []]);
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
    const lying = new AssetService({ repo: new AssetRepository(db), phoenix: { assets: () => Promise.resolve([]), depth: () => Promise.reject(new Error("down")) }, tokens: () => Promise.resolve([token(FAKE, { name: "Fake" }), token(BONK, { name: "Real" })]), traded: () => Promise.resolve(new Set()), clock }, new AssetList({ assets: () => Promise.resolve([]), prices: () => Promise.resolve([]) }, clock));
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
  it("gives each market its price and its day, asking once for many people", async () => {
    const first = await s.browse(U, { kind: "perp", query: "" });
    expect(first).toMatchObject({ ok: true, value: { assets: [{ ref: "SOL", price_usd: 59.33, change_24h_pct: 0.4 }, { ref: "SOLV", price_usd: 2, change_24h_pct: null }, { ref: "NVDA", price_usd: null, change_24h_pct: null }] } });
    await s.browse(OTHER, { kind: "perp", query: "sol" });
    expect(asked).toBe(1);
    clock.advance(20_000);
    prices = [{ symbol: "SOL", usd: 61, change24hPct: 1, dayVolumeUsd: 1 }];
    expect(await s.browse(U, { kind: "perp", query: "SOL" })).toMatchObject({ ok: true, value: { assets: [{ price_usd: 61 }, { ref: "SOLV", price_usd: null }] } });
  });
  // Invariant: whatever the wait, a price is shown only while it is under two minutes old, and the list opens either way.
  it("MN-AS-3: never shows an old price", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 4 * PRICE_OLD_MS }), async (wait) => {
        noPrices = false;
        clock.advance(PRICE_OLD_MS);
        await s.browse(U, { kind: "perp", query: "SOL" });
        noPrices = true;
        clock.advance(wait);
        expect(await s.browse(U, { kind: "perp", query: "SOL" })).toMatchObject({ ok: true, value: { total: 2, assets: [{ ref: "SOL", price_usd: wait < PRICE_OLD_MS ? 59.33 : null }, {}] } });
      }),
      { numRuns: 60, examples: [[PRICE_OLD_MS - 1], [PRICE_OLD_MS]] },
    );
  });
  // Invariant: in whatever order overlapping reads are answered, the price kept is the one asked for last.
  it("MN-AS-3: a slow answer never replaces a newer one", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: 2, max: 8 }), async (sched, reads) => {
        let n = 0;
        const list = new AssetList({ assets: () => Promise.resolve([]), prices: () => ((n += 1), sched.schedule(Promise.resolve([{ symbol: "SOL", usd: n, change24hPct: null, dayVolumeUsd: 0 }]))) }, clock);
        const all = Promise.all(Array.from({ length: reads }, () => (clock.advance(1), list.prices())));
        await sched.waitFor(all);
        expect([n, (await list.prices()).get("SOL")?.usd]).toEqual([reads, reads]);
      }),
    );
  });
  // Invariant: nothing is lost or added, the majors that are there come first in their order, and the rest never rise in volume.
  it("lists the majors first, then the most traded", () => {
    const symbols = fc.uniqueArray(fc.oneof(fc.constantFrom("BTC", "ETH", "SOL", "SOLV"), fc.stringMatching(/^[A-Z]{1,6}$/)), { maxLength: 40 });
    fc.assert(
      fc.property(symbols, fc.func(fc.double({ min: 0, max: Number.MAX_SAFE_INTEGER, noNaN: true })), (all, volume) => {
        const got = inOrder(all.map((symbol) => ({ symbol })), "", volume).map((a) => a.symbol);
        const majors = ["BTC", "ETH", "SOL"].filter((m) => all.includes(m));
        expect([...got].sort()).toEqual([...all].sort());
        expect(got.slice(0, majors.length)).toEqual(majors);
        const rest = got.slice(majors.length).map((m) => volume(m));
        expect(rest).toEqual([...rest].sort((a, b) => b - a));
      }),
    );
    expect(inOrder(["ETHFI", "BTC", "AETH", "ETH"].map((symbol) => ({ symbol })), "eth", (m) => (m === "AETH" ? 9 : 1)).map((a) => a.symbol)).toEqual(["ETH", "ETHFI", "BTC", "AETH"]);
    // The market asked for by its full symbol beats a major that only starts with it.
    expect(inOrder(["SOL", "S"].map((symbol) => ({ symbol })), "S", () => 0).map((a) => a.symbol)).toEqual(["S", "SOL"]);
    expect(inOrder(["B", "C", "A"].map((symbol) => ({ symbol })), "", () => 0).map((a) => a.symbol)).toEqual(["A", "B", "C"]);
  });
  it("uses the last list when Phoenix is down, and says so when there is none", async () => {
    await s.browse(U, { kind: "perp", query: "" });
    down = true;
    clock.advance(11 * 60_000);
    expect(await s.browse(U, { kind: "perp", query: "" })).toMatchObject({ ok: true, value: { total: 3 } });
    expect(await s.browse(U, { kind: "token", query: "" })).toMatchObject({ ok: false, error: { code: "internal", message: "the asset list did not answer" } });
  });
  it("asks for the list again only after ten minutes, and fails when it never had one", async () => {
    const browse = () => s.browse(U, { kind: "perp", query: "" });
    down = true;
    const failed = { ok: false, error: { code: "internal", message: "the asset list did not answer", fix: "try again in a minute" } };
    expect([await browse(), await s.add(U, { kind: "perp", ref: "SOL" }), await s.depth("SOL")]).toMatchObject([failed, failed, failed]);
    down = false;
    listed = 0;
    await browse();
    clock.advance(10 * 60_000 - 1);
    await browse();
    expect(listed).toBe(1);
    clock.advance(1);
    await browse();
    expect(listed).toBe(2);
  });
  it("sends every field of a market and of a token, and at most sixty tokens", async () => {
    perps = [perp("ZED", { class: "fx", logo: "l", open: false }), perp("SOL")];
    expect(await s.browse(U, { kind: "perp", query: "ZED" })).toEqual({ ok: true, value: { kind: "perp", total: 1, classes: ["crypto", "fx"], assets: [{ kind: "perp", ref: "ZED", symbol: "ZED", name: "ZED name", logo: "l", class: "fx", mine: false, in_strategies: false, verified: true, max_leverage: 10, open: false, price_usd: null, change_24h_pct: null }] } });
    tokens = [token(BONK, { launchpad: "pump" }), ...Array.from({ length: 60 }, () => token(FAKE))];
    const r = await s.browse(U, { kind: "token", query: "" });
    expect(r).toMatchObject({ ok: true, value: { kind: "token", total: 61 } });
    const sent = r.ok ? z.object({ assets: z.array(z.unknown()) }).parse(r.value).assets : [];
    expect(sent.length).toBe(60);
    expect(sent.slice(0, 2)).toEqual([BONK, FAKE].map((ref, i) => ({ kind: "token", ref, symbol: "BONK", name: "Bonk", logo: null, class: i === 0 ? "pump" : "token", mine: false, in_strategies: false, verified: false, price_usd: 1, market_cap_usd: 2, liquidity_usd: 3, change_24h_pct: 4 })));
  });
  it("says what was added, removed or refused", async () => {
    expect(await s.add(U, { kind: "perp", ref: "SOL" })).toEqual({ ok: true, value: { added: "SOL", kind: "perp", ref: "SOL" } });
    expect(await s.remove(U, { kind: "perp", ref: "SOL" })).toEqual({ ok: true, value: { removed: "SOL" } });
    const fix = "browse_assets finds one by name";
    expect(await s.add(U, { kind: "perp", ref: "NOPE" })).toMatchObject({ error: { message: "no market NOPE", path: "ref", fix } });
    expect(await s.add(U, { kind: "token", ref: `${FAKE.slice(0, -1)}Q` })).toMatchObject({ error: { message: `no token ${FAKE.slice(0, -1)}Q`, path: "ref", fix } });
    expect(await s.depth("NOPE")).toMatchObject({ error: { message: "no market NOPE", fix } });
  });
  it("reads a search, and refuses what is not an address", () => {
    expect(BrowseInput.parse({})).toEqual({ kind: "perp", query: "" });
    expect(BrowseInput.parse({ kind: "token", query: "  bonk ", class: "fx" })).toEqual({ kind: "token", query: "bonk", class: "fx" });
    expect([{ query: "x".repeat(61) }, { class: "x".repeat(41) }, { kind: "pool" }, { other: 1 }].map((i) => BrowseInput.safeParse(i).success)).toEqual([false, false, false, false]);
    const ok = (ref: string): boolean => AssetInput.safeParse({ kind: "token", ref }).success;
    expect([ok(BONK), ok(`${BONK}!`), ok(`!${BONK}`), ok("DezX"), ok(BONK.replace("D", "0"))]).toEqual([true, false, false, false, false]);
  });
});
