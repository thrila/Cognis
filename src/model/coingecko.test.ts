import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { OnchainTrade, parseStreamMessage, PoolDetails } from "./coingecko.js";

// MN-TR-3: nothing that fails parsing comes out as data. Every required field the recorder
// reads is broken in turn, and arbitrary JSON is thrown at the parser.

const amountArb = fc.double({ min: 0, max: 1e12, noNaN: true, noDefaultInfinity: true });
const tradeArb = fc.record({
  c: fc.constant("G2"),
  n: fc.constantFrom("solana", "eth"),
  pa: fc.string({ minLength: 32, maxLength: 44 }),
  tx: fc.string({ minLength: 1, maxLength: 88 }),
  ty: fc.constantFrom("b", "s"),
  to: amountArb,
  toq: amountArb,
  vo: amountArb,
  pu: amountArb,
  pc: fc.option(amountArb, { nil: null }),
  t: fc.integer({ min: 1, max: 4_102_444_800_000 }),
});

// Values that are wrong for each kind of required field: wrong type, negative, empty, null.
const BAD_FOR_STRING: unknown[] = [null, 1, true, {}, [], ""];
const BAD_FOR_NUMBER: unknown[] = [null, "1", -1, true, {}, []];
const REQUIRED: [string, unknown[]][] = [
  ["n", BAD_FOR_STRING],
  ["pa", BAD_FOR_STRING],
  ["tx", BAD_FOR_STRING],
  ["ty", [...BAD_FOR_STRING, "x"]],
  ["to", BAD_FOR_NUMBER],
  ["toq", BAD_FOR_NUMBER],
  ["vo", BAD_FOR_NUMBER],
  ["pu", BAD_FOR_NUMBER],
  ["t", [...BAD_FOR_NUMBER, 0, 1.5]],
];
const breakArb = fc.constantFrom(...REQUIRED).chain(([field, bad]) => fc.record({ field: fc.constant(field), bad: fc.option(fc.constantFrom(...bad), { nil: undefined }) }));

describe("CoinGecko stream messages (MN-TR-3)", () => {
  it("parse every valid trade, bare or wrapped, with extra fields", () => {
    fc.assert(
      fc.property(tradeArb, fc.boolean(), (t, wrapped) => {
        const body = { ...t, txf: "sender", bn: 123, future_field: "x" };
        const m = parseStreamMessage(JSON.stringify(wrapped ? { identifier: '{"channel":"OnchainTrade"}', message: body } : body));
        expect(m.kind).toBe("trade");
        if (m.kind === "trade") expect([m.trade.tx, m.trade.to, m.trade.t]).toEqual([t.tx, t.to, t.t]);
      }),
    );
  });

  it("never return a trade when a required field is missing or wrong", () => {
    fc.assert(
      fc.property(tradeArb, breakArb, (t, { field, bad }) => {
        const broken: Record<string, unknown> = { ...t };
        if (bad === undefined) delete broken[field];
        else broken[field] = bad;
        expect(parseStreamMessage(JSON.stringify(broken)).kind).toBe("rejected");
      }),
      { numRuns: 1_000 },
    );
  });

  it("never throw, and return data only when the schema accepts it", () => {
    fc.assert(
      fc.property(fc.oneof(fc.json(), fc.string(), tradeArb.map((t) => JSON.stringify(t))), (text) => {
        const m = parseStreamMessage(text);
        if (m.kind === "trade") expect(OnchainTrade.safeParse(m.trade).success).toBe(true);
      }),
      { numRuns: 2_000 },
    );
  });

  it("recognise candles, pool stats and control replies", () => {
    const candle = { ch: "G3", n: "solana", pa: "pool", to: "base", i: "1s", o: 1, h: 2, l: 0.5, c: 1.5, v: 100, t: 1_790_000_000 };
    expect(parseStreamMessage(JSON.stringify(candle)).kind).toBe("ohlcv");
    expect(parseStreamMessage(JSON.stringify({ ...candle, v: null })).kind).toBe("rejected");
    const w = { b: 1, s: 2, by: 1, sl: 1, bvo: 10, svo: 20 };
    expect(parseStreamMessage(JSON.stringify({ c: "G5", n: "solana", pa: "pool", m5: w, h1: w, h24: w, t: 1_790_000_000 })).kind).toBe("pool_stats");
    expect(parseStreamMessage(JSON.stringify({ c: "G5", n: "solana", pa: "pool", m5: w, h1: w, t: 1 })).kind).toBe("rejected");
    expect(parseStreamMessage('{"code":3000,"message":"Connection established"}')).toEqual({ kind: "control", code: 3000, type: null });
    expect(parseStreamMessage('{"type":"confirm_subscription","identifier":"{}"}')).toEqual({ kind: "control", code: null, type: "confirm_subscription" });
    expect(parseStreamMessage("not json").kind).toBe("rejected");
    expect(parseStreamMessage("[1,2]").kind).toBe("rejected");
  });
});

describe("CoinGecko pool details (MN-TR-3)", () => {
  const ok = {
    data: {
      id: "solana_pool",
      attributes: {
        address: "HUN4vy89LqLHWjqt4pLH9rhp5vDUJsAFVA5zhxRo15fV",
        name: "ALPACAS / WBTC",
        base_token_price_usd: "0.0000163982437483064771772377881964738045805120182287899686435405784",
        quote_token_price_usd: "47204.745956774678413613634807487329574849193057920673164875082",
        base_token_price_quote_token: "0.0000000003473854888",
        reserve_in_usd: "6838.7966",
        pool_fee_percentage: null,
        volume_usd: { m5: "1", h1: "2", h24: "143935.273709626" },
        transactions: { m5: { buys: 1, sells: 2 }, h1: { buys: 3, sells: 4 }, h24: { buys: 2746, sells: 1689 } },
      },
      relationships: { base_token: { data: { id: "a" } }, quote_token: { data: { id: "b" } }, dex: { data: { id: "raydium" } } },
    },
  };
  const withReserve = (v: unknown) => ({ ...ok, data: { ...ok.data, attributes: { ...ok.data.attributes, reserve_in_usd: v } } });

  it("keep prices and reserves as decimal strings and refuse anything else", () => {
    const parsed = PoolDetails.safeParse(ok);
    expect(parsed.success && parsed.data.data.attributes.base_token_price_usd).toBe(ok.data.attributes.base_token_price_usd);
    for (const bad of [6838.7966, "1e5", "-1", "", " 1", "NaN"]) expect(PoolDetails.safeParse(withReserve(bad)).success).toBe(false);
  });

  it("accept a null reserve, which CoinGecko sends for some pools (seen live, 2026-12-11)", () => {
    const parsed = PoolDetails.safeParse(withReserve(null));
    expect(parsed.success && parsed.data.data.attributes.reserve_in_usd).toBeNull();
  });
});
