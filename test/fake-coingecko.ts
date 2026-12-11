import fc from "fast-check";
import type { PoolId } from "../src/model/units.js";

// A fault-injecting fake of CoinGecko's on-chain stream (checklist section 5): from a list of
// true swaps it produces, second by second, what a flaky beta socket would deliver: messages
// dropped, delayed into a later second, duplicated, reordered, mixed with garbage, and whole
// windows lost while disconnected. REST backfill returns the truth.

export interface TrueSwap {
  readonly pool: PoolId;
  readonly second: number;
  readonly txHash: string;
  readonly side: "buy" | "sell";
  /** Whole tokens, at most 15 significant digits so a JSON float prints back the same. */
  readonly base: string;
  readonly quote: string;
}

export type Fault = "none" | "drop" | "delay" | "duplicate";

export interface Plan {
  readonly swaps: readonly TrueSwap[];
  /** One entry per swap. */
  readonly faults: readonly Fault[];
  /** Seconds the socket is down: anything sent in them is lost. */
  readonly down: ReadonlySet<number>;
  /** Garbage frames per second. */
  readonly garbage: readonly string[][];
  readonly seconds: number;
  readonly shuffleSeed: number;
}

const amountArb = fc
  // Below 10^9 whole tokens: with 9 decimals that still fits a u64 of base units, as SPL amounts must.
  .tuple(fc.bigInt({ min: 1n, max: 999_999_999n }), fc.integer({ min: 0, max: 9 }))
  .map(([digits, places]) => {
    const s = digits.toString().padStart(places + 1, "0");
    return (places === 0 ? s : `${s.slice(0, s.length - places)}.${s.slice(s.length - places)}`).replace(/^0+(?=\d)/, "");
  });

const garbageArb = fc.oneof(
  fc.constant("not json"),
  fc.constant('{"c":"G2","pa":"x"}'),
  fc.constant('{"c":"G2","n":"solana","pa":"P","tx":"t","ty":"b","to":-1,"toq":1,"vo":1,"pu":1,"t":1}'),
  fc.json(),
);

export const planArb = (pools: readonly PoolId[]): fc.Arbitrary<Plan> =>
  fc.integer({ min: 5, max: 40 }).chain((seconds) =>
    fc
      .record({
        swaps: fc.uniqueArray(
          fc.record({
            pool: fc.constantFrom(...pools),
            second: fc.integer({ min: 0, max: seconds - 1 }),
            // A few tx hashes, so some transactions swap one pool more than once.
            txHash: fc.constantFrom("tx_a", "tx_b", "tx_c", "tx_d"),
            side: fc.constantFrom<"buy" | "sell">("buy", "sell"),
            base: amountArb,
            quote: amountArb,
          }),
          // Distinct swaps: the provisional key cannot tell identical swaps apart.
          { selector: (s) => `${s.pool}|${s.txHash}|${s.side}|${s.base}|${s.quote}`, maxLength: 60 },
        ),
        down: fc.uniqueArray(fc.integer({ min: 0, max: seconds - 1 }), { maxLength: Math.floor(seconds / 3) }),
        garbage: fc.array(fc.array(garbageArb, { maxLength: 2 }), { minLength: seconds, maxLength: seconds }),
        shuffleSeed: fc.integer(),
      })
      .chain((r) =>
        fc.array(fc.constantFrom<Fault>("none", "none", "drop", "delay", "duplicate"), { minLength: r.swaps.length, maxLength: r.swaps.length }).map((faults) => ({
          swaps: r.swaps,
          faults,
          down: new Set(r.down),
          garbage: r.garbage,
          seconds,
          shuffleSeed: r.shuffleSeed,
        })),
      ),
  );

export const tradeMessage = (s: TrueSwap, ms: number): string =>
  JSON.stringify({ c: "G2", n: "solana", pa: s.pool, tx: s.txHash, ty: s.side === "buy" ? "b" : "s", to: Number(s.base), toq: Number(s.quote), vo: 1, pu: 1, t: ms, txf: null, bn: 1 });

/** What the socket delivers in each second, after faults. */
export function deliveries(plan: Plan): string[][] {
  const out: string[][] = Array.from({ length: plan.seconds }, () => []);
  plan.swaps.forEach((s, i) => {
    const fault = plan.faults[i] ?? "none";
    const msg = tradeMessage(s, s.second * 1000);
    const at = fault === "delay" ? Math.min(plan.seconds - 1, s.second + 2) : s.second;
    if (fault === "drop") return;
    out[at]?.push(msg);
    if (fault === "duplicate") out[Math.min(plan.seconds - 1, at + 1)]?.push(msg);
  });
  plan.garbage.forEach((g, second) => out[second]?.push(...g));
  // Lost while down; reorder what is left within each second.
  let seed = plan.shuffleSeed >>> 0;
  return out.map((msgs, second) => {
    if (plan.down.has(second)) return [];
    const copy = [...msgs];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      const j = seed % (i + 1);
      const a = copy[i];
      const b = copy[j];
      if (a !== undefined && b !== undefined) {
        copy[i] = b;
        copy[j] = a;
      }
    }
    return copy;
  });
}
