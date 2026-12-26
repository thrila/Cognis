import { describe, expect, it } from "vitest";
import { GarudaCandles, GarudaMarkets, GarudaRules, type VenueOrder } from "../model/venue.js";
import { newGaruda, type VenueFetch } from "./garuda.js";

const ACCOUNT = { id: "a1", mode: "connected", tier: "squire", stage: "evaluation", status: "active", startingBalance: 5000, balance: 5000.1, equity: 4990.123456, risk: { startOfDayBalance: 5000, dailyLocked: false }, positions: [{ symbol: "SOL", side: "short", size: 1.5, entryPrice: 151.20999999999998, markPrice: 152 }] };
const K = { secret: "gks_abcdefgh", accountId: "chal-9" };
const ORDER: VenueOrder = { symbol: "SOL", side: "buy", size: 1_234_567n, reduceOnly: false, stop: 14_850_000_000n, take: null };

type Sent = Parameters<VenueFetch>;
const reply = (status: number, body: unknown, sent: Sent[] = []): VenueFetch => (...a) => (sent.push(a), Promise.resolve({ status, text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)) }));

describe("Garuda client", () => {
  // MN-EX-5
  it("sends the key only to Garuda's host, in a header, and never follows a redirect", async () => {
    const sent: Sent[] = [];
    const g = newGaruda(reply(200, { account: ACCOUNT }, sent));
    await g.account(K);
    await g.order(K, ORDER, "ord_1");
    for (const [url, init] of sent) {
      expect(new URL(url).origin).toBe("https://garuda.markets");
      expect(url + (init.body ?? "")).not.toContain("gks_");
      expect(init.redirect).toBe("manual");
      expect(init.headers["authorization"]).toBe("Bearer gks_abcdefgh");
      expect(init.headers["x-garuda-account"]).toBe("chal-9");
    }
    expect(sent[1]?.[1].headers["idempotency-key"]).toBe("ord_1");
    expect(JSON.parse(sent[1]?.[1].body ?? "{}")).toEqual({ symbol: "SOL", side: "buy", size: 1.234567, type: "market", stopLoss: 148.5 });
    await newGaruda(reply(200, { markets: [] }, sent)).markets();
    expect(sent.at(-1)?.[1].headers["authorization"]).toBeUndefined();
  });

  it("reads an account's noisy numbers as exact ones, and an unknown status as over", async () => {
    const a = await newGaruda(reply(200, { account: ACCOUNT })).account(K);
    expect(a).toMatchObject({ equity: 4_990_123_456n, balance: 5_000_100_000n, status: "active", positions: [{ size: 1_500_000n, entry: 15_121_000_000n }] });
    expect((await newGaruda(reply(200, { account: { ...ACCOUNT, status: "locked" } })).account(K)).status).toBe("breached");
    await expect(newGaruda(reply(200, { account: { ...ACCOUNT, balance: "5000" } })).account(K)).rejects.toThrow("expected shape");
  });

  it("calls an order rejected only when Garuda says so; anything unclear is unknown", async () => {
    const kind = async (f: VenueFetch): Promise<string> => (await newGaruda(f).order(K, ORDER, "x")).kind;
    expect(await kind(reply(422, { error: "no_margin", message: "Not enough margin" }))).toBe("rejected");
    expect(await kind(reply(201, { accepted: true, account: ACCOUNT }))).toBe("accepted");
    for (const f of [reply(500, {}), reply(502, "<html>"), reply(201, { accepted: true }), reply(302, ""), reply(408, {}), reply(409, {}), () => Promise.reject(new TypeError("network"))]) expect(await kind(f)).toBe("unknown");
    const slow: VenueFetch = (_u, i) => new Promise((_r, no) => i.signal.addEventListener("abort", () => no(i.signal.reason instanceof Error ? i.signal.reason : new Error("aborted"))));
    expect(await newGaruda(slow, 20).order(K, ORDER, "x")).toEqual({ kind: "unknown", reason: "Garuda did not answer in time" });
  });

  it("reads tiers, markets and candles, leaving out what it cannot size in dollars", () => {
    const share = { dailyLossPct: 0.03, maxDrawdownPct: 0.06, profitTargetPct: 0.1, minTradingDays: 3, bestDayMaxShare: 0.5, profitSplit: 0.8 };
    const t = (id: string, accountSize: number, payouts = true) => ({ id, name: id, accountSize, fee: 10, payouts });
    const rules = GarudaRules.parse({ common: share, tiers: { knight: t("knight", 10_000), demo: t("demo", 5_000, false), pixel_knight: t("pixel_knight", 1_000) }, bestDayMaxShareByTier: { pixel_knight: 1 } });
    expect(rules.map((r) => [r.id, r.dailyLossBps, r.bestDayMaxBps])).toEqual([["pixel_knight", 300, null], ["knight", 300, 5_000]]);
    expect(GarudaRules.safeParse({ common: { ...share, dailyLossPct: 0 }, tiers: { a: t("a", 1) } }).success).toBe(false);
    const m = (symbol: string) => ({ symbol, class: "fx", maxLeverage: 10, tradable: true });
    expect(GarudaMarkets.parse({ markets: [m("USDJPY"), m("EURUSD"), m("SOL"), { symbol: "bad symbol" }] }).map((x) => x.symbol)).toEqual(["EURUSD", "SOL"]);
    const c = (time: number, close: number) => ({ time, open: 10, high: 10.5, low: 9.5, close });
    expect(GarudaCandles.parse({ candles: [c(2, 11), c(1, 10), c(2, 12)] }).map((x) => [x.time, x.high])).toEqual([[1, 1_050_000_000n], [2, 1_200_000_000n]]);
    expect(GarudaCandles.safeParse({ candles: [c(1, 0)] }).success).toBe(false);
  });
});
