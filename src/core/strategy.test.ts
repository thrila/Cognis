import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Fraction } from "../model/decimal.js";
import {
  EXAMPLE_STRATEGY,
  exitReason,
  holds,
  type Metric,
  type MetricView,
  parseStrategy,
  StrategyInput,
  strategyJsonSchema,
  wantsEntry,
} from "./strategy.js";

const Plain = StrategyInput.loose();
function clone(): Record<string, unknown> {
  const copy: unknown = JSON.parse(JSON.stringify(EXAMPLE_STRATEGY));
  const parsed = Plain.safeParse(copy);
  if (!parsed.success) throw new Error("example must parse");
  return { ...parsed.data };
}
const viewOf = (values: Partial<Record<Metric, Fraction>>): MetricView => (m) => values[m] ?? null;
const f = (num: bigint, den = 1n): Fraction => ({ num, den });

describe("parseStrategy", () => {
  it("accepts the documented example", () => {
    const r = parseStrategy(EXAMPLE_STRATEGY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.strategy.size.maxSlippageBps).toBe(200);
    expect(r.strategy.risk.maxDrawdownBps).toBe(2_000);
    expect(r.strategy.entry.conditions[1]).toEqual({ metric: "liquidity_usd", op: ">", value: f(50_000n), ticks: 60 });
  });

  it("explains a percent written as basis points, with its path and a fix", () => {
    const r = parseStrategy({ ...clone(), exit: { any: [{ type: "stop_loss_pct", value: 1500 }] } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.path === "exit.any[0].value" && i.code === "too_big" && i.message.includes("did you mean 15?"))).toBe(true);
    expect(r.example).toBe(EXAMPLE_STRATEGY);
  });

  it("names unknown fields, bad enums, wrong types and too-fine values", () => {
    const r = parseStrategy({ ...clone(), extra: 1, size: { type: "all_in", value: "10", max_slippage_pct: 2 } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const codes = r.issues.map((i) => `${i.code}@${i.path}`);
    expect(codes).toContain("unknown_field@(root)");
    expect(codes).toContain("not_allowed@size.type");
    expect(codes).toContain("wrong_type@size.value");

    const r2 = parseStrategy({ ...clone(), size: { type: "pct_equity", value: 10, max_slippage_pct: 2.001 } });
    expect(!r2.ok && r2.issues[0]).toMatchObject({ code: "too_precise", path: "size.max_slippage_pct" });
    const r3 = parseStrategy({ ...clone(), size: { type: "pct_equity", value: 150, max_slippage_pct: 2 } });
    expect(!r3.ok && r3.issues[0]).toMatchObject({ code: "too_big", path: "size.value" });
  });

  it("refuses ticks on a non-change metric and a non-address pool", () => {
    const r = parseStrategy({
      ...clone(),
      entry: { any: [{ metric: "liquidity_usd", op: ">", value: 1, ticks: 5 }] },
      universe: { max_pools: 1, pools: ["not-a-pool"] },
    });
    expect(!r.ok && r.issues.map((i) => i.path)).toEqual(["universe.pools[0]", "entry.any[0].ticks"]);
  });

  // MN-ST-2: parsing any JSON never throws, and anything accepted is schema-valid, so an
  // invalid strategy never reaches a run.
  it("never throws, and accepts only schema-valid input", () => {
    fc.assert(
      fc.property(fc.oneof(fc.jsonValue(), fc.constant(EXAMPLE_STRATEGY)), (input) => {
        const r = parseStrategy(input);
        return !r.ok || StrategyInput.safeParse(input).success;
      }),
      { numRuns: 5_000 },
    );
  });

  // MN-ST-1: strings that look like code stay strings; nothing is evaluated.
  it("treats code-shaped text as plain data", () => {
    const g: Record<string, unknown> = globalThis;
    const r = parseStrategy({ ...clone(), name: "globalThis.__pwned = 1" });
    expect(r.ok && r.strategy.name).toBe("globalThis.__pwned = 1");
    expect(g["__pwned"]).toBeUndefined();
  });

  it("publishes a JSON Schema with every top-level field", () => {
    const schema = z.object({ type: z.literal("object"), required: z.array(z.string()) }).safeParse(strategyJsonSchema());
    expect(schema.success).toBe(true);
    for (const field of ["name", "universe", "entry", "size", "exit", "risk"]) expect(schema.data?.required).toContain(field);
  });
});

describe("evaluation", () => {
  it("compares exactly at the boundary for each operator", () => {
    const c = (op: ">" | "<" | ">=" | "<=") => ({ metric: "price_usd" as const, op, value: f(4n, 10_000_000n), ticks: 60 });
    const at = viewOf({ price_usd: f(40n, 100_000_000n) });
    expect(holds(c(">"), at)).toBe(false);
    expect(holds(c(">="), at)).toBe(true);
    expect(holds(c("<"), at)).toBe(false);
    expect(holds(c("<="), at)).toBe(true);
    expect(holds(c(">="), viewOf({}))).toBe(false);
  });

  it("enters on all or any", () => {
    const r = parseStrategy(EXAMPLE_STRATEGY);
    if (!r.ok) throw new Error("example must parse");
    expect(wantsEntry(r.strategy, viewOf({ volume_1h_change_pct: f(101n), liquidity_usd: f(50_001n) }))).toBe(true);
    expect(wantsEntry(r.strategy, viewOf({ volume_1h_change_pct: f(101n), liquidity_usd: f(50_000n) }))).toBe(false);
    const any = { ...r.strategy, entry: { ...r.strategy.entry, mode: "any" as const } };
    expect(wantsEntry(any, viewOf({ volume_1h_change_pct: f(101n) }))).toBe(true);
    expect(wantsEntry(any, viewOf({}))).toBe(false);
  });

  it("fires stop loss and take profit exactly at their thresholds", () => {
    const r = parseStrategy(EXAMPLE_STRATEGY);
    if (!r.ok) throw new Error("example must parse");
    const pos = { entryPrice: f(1n), openedTick: 0 };
    // stop 12%: 0.88 fires, 0.8801 does not; take profit 30%: 1.3 fires, 1.2999 does not
    expect(exitReason(r.strategy, viewOf({ price_usd: f(88n, 100n) }), pos, 1)).toBe("stop_loss");
    expect(exitReason(r.strategy, viewOf({ price_usd: f(8801n, 10_000n), liquidity_change_pct: f(0n) }), pos, 1)).toBeNull();
    expect(exitReason(r.strategy, viewOf({ price_usd: f(13n, 10n) }), pos, 1)).toBe("take_profit");
    expect(exitReason(r.strategy, viewOf({ price_usd: f(12_999n, 10_000n) }), pos, 1)).toBeNull();
    expect(exitReason(r.strategy, viewOf({ price_usd: f(1n), liquidity_change_pct: f(-41n) }), pos, 1)).toBe("condition");
    const hold = { ...r.strategy, exits: [{ kind: "max_hold" as const, ticks: 5 }] };
    expect(exitReason(hold, viewOf({}), pos, 4)).toBeNull();
    expect(exitReason(hold, viewOf({}), pos, 5)).toBe("max_hold");
  });

  // Invariant: stop loss fires exactly when price <= entry * (1 - pct/100), against a reference
  // computed with plain integers scaled by 10^4 (exact below 2^53).
  it("fires stop loss exactly when the reference says so", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000 }), fc.integer({ min: 1, max: 10 ** 8 }), fc.integer({ min: 1, max: 10 ** 8 }), (pctBps, entry, price) => {
        const strategy = parseStrategy({ ...clone(), exit: { any: [{ type: "stop_loss_pct", value: pctBps / 100 }] } });
        if (!strategy.ok) return false;
        const fired = exitReason(strategy.strategy, viewOf({ price_usd: f(BigInt(price)) }), { entryPrice: f(BigInt(entry)), openedTick: 0 }, 0) === "stop_loss";
        return fired === price * 10_000 <= entry * (10_000 - pctBps);
      }),
      { numRuns: 10_000 },
    );
  });

  // Invariant: take profit fires exactly when price >= entry * (1 + pct/100).
  it("fires take profit exactly when the reference says so", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100_000 }), fc.integer({ min: 1, max: 10 ** 6 }), fc.integer({ min: 1, max: 10 ** 8 }), (pctBps, entry, price) => {
        const strategy = parseStrategy({ ...clone(), exit: { any: [{ type: "take_profit_pct", value: pctBps / 100 }] } });
        if (!strategy.ok) return false;
        const fired = exitReason(strategy.strategy, viewOf({ price_usd: f(BigInt(price)) }), { entryPrice: f(BigInt(entry)), openedTick: 0 }, 0) === "take_profit";
        return fired === price * 10_000 >= entry * (10_000 + pctBps);
      }),
      { numRuns: 10_000 },
    );
  });
});
