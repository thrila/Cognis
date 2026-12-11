import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deliveries, planArb } from "../../test/fake-coingecko.js";
import { P1, P2 } from "../../test/fixtures.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { decodeFrame } from "../core/tape-codec.js";
import { PoolDetails } from "../model/coingecko.js";
import { Bps, Ratio } from "../model/units.js";
import { fixedClock } from "../platform/clock.js";
import { newRecordingRepository, type RecordingRepository } from "../repository/recording.js";
import { anchorFrom, Recorder, type RecorderPool } from "./recorder.js";
import { restSwapIndex } from "./trade-key.js";

// The recorder end to end over SQLite, fed by a fault-injecting fake stream: drops, delays,
// duplicates, reordering, garbage and disconnects; then REST backfill of the truth.

const TAPE = "tape_aaaaaaaaaa";
const POOLS: RecorderPool[] = [
  { pool: P1, network: "solana", baseDecimals: 6, quoteDecimals: 9, feeBps: Bps.parse(25), quoteIsSol: true },
  { pool: P2, network: "solana", baseDecimals: 9, quoteDecimals: 6, feeBps: Bps.parse(30), quoteIsSol: false },
];
const details = (balances: boolean) =>
  PoolDetails.parse({
    data: {
      id: "solana_x",
      attributes: {
        address: "x",
        name: "X / SOL",
        base_token_price_usd: "2",
        quote_token_price_usd: "200",
        base_token_price_quote_token: "0.01",
        reserve_in_usd: "400000",
        ...(balances ? { base_token_balance: "100000", quote_token_balance: "1000" } : {}),
        volume_usd: { m5: "1", h1: "2", h24: "3" },
        transactions: { m5: { buys: 1, sells: 1 }, h1: { buys: 1, sells: 1 }, h24: { buys: 1, sells: 1 } },
      },
      relationships: { base_token: { data: { id: "a" } }, quote_token: { data: { id: "b" } }, dex: { data: { id: "raydium" } } },
    },
  });

let db: TestDb;
let repo: RecordingRepository;
beforeEach(async () => {
  db = sqliteDb();
  repo = newRecordingRepository(db);
  await repo.start({ id: TAPE, name: "t", poolAddresses: [P1, P2], tickSeconds: 1, startedAt: 0, endedAt: null, status: "recording", r2Key: null });
});
afterEach(() => db.close());

const newRecorder = (frames: number[] = []) => {
  const clock = fixedClock(0);
  const r = new Recorder({
    tapeId: TAPE,
    pools: POOLS,
    repo,
    clock,
    monthlyBudgetTenths: 10n ** 12n,
    onFrame: (f) => Promise.resolve(void frames.push(f.tick)),
  });
  r.setSolUsd(Ratio.parse({ num: 1n, den: 5_000n }));
  for (const p of POOLS) r.onAnchor(p.pool, details(true));
  return { r, clock };
};

describe("recorder under a faulty stream", () => {
  it("stores every true trade exactly once, nothing else, and records every down second as a gap", async () => {
    await fc.assert(
      fc.asyncProperty(planArb([P1, P2]), async (plan) => {
        await db.batch([db.prepare("DELETE FROM trades"), db.prepare("DELETE FROM tape_frames"), db.prepare("DELETE FROM tape_gaps")]);
        const ticks: number[] = [];
        const { r, clock } = newRecorder(ticks);
        const sent = deliveries(plan);
        for (let second = 0; second < plan.seconds; second += 1) {
          for (const m of sent[second] ?? []) r.onMessage(m);
          clock.advance(1_000);
          await r.onSecond(second, !plan.down.has(second));
        }
        await r.finish();
        // REST backfill per pool: the truth, overlapping what the stream already stored.
        for (const p of POOLS) {
          const truth = plan.swaps.filter((s) => s.pool === p.pool);
          await r.onBackfill(p.pool, truth.map((s) => ({ txHash: s.txHash, side: s.side, baseAmount: s.base, quoteAmount: s.quote, priceUsd: "1", ts: s.second * 1000 })));
        }

        // MN-TR-5 and MN-TR-3: exactly the true swaps, once each, and no garbage.
        const stored = (await repo.trades(TAPE)).map((t) => `${t.poolAddress}|${t.txHash}|${t.swapIndex}`).sort();
        const expected = plan.swaps.map((s) => `${s.pool}|${s.txHash}|${restSwapIndex(s.side, s.base, s.quote) ?? -1}`).sort();
        expect(stored).toEqual(expected);

        // MN-TR-2: one frame per second, strictly increasing, decodable.
        const frames = await repo.frames(TAPE, 0, plan.seconds);
        expect(frames.map((f) => f.tick)).toEqual(Array.from({ length: plan.seconds }, (_, i) => i));
        expect(frames.every((f) => decodeFrame(f.frameJson) !== null)).toBe(true);
        expect(ticks).toEqual(frames.map((f) => f.tick));

        // MN-TR-6: every down second is in exactly one gap; no up second is in any.
        const gaps = await repo.gaps(TAPE);
        for (let second = 0; second < plan.seconds; second += 1) {
          const n = gaps.filter((g) => g.fromTick <= second && second <= g.toTick).length;
          expect(n).toBe(plan.down.has(second) ? 1 : 0);
        }
      }),
      { numRuns: 150 },
    );
  });

  // MN-TR-1: a repeat of a stored trade, gap or frame changes nothing already on the tape.
  it("keeps the first copy of every row", async () => {
    const t = { tapeId: TAPE, poolAddress: P1, txHash: "tx", swapIndex: 7, ts: 1_000, side: "buy" as const, amountBase: "5", amountQuote: "6", priceUsd: "1" };
    await repo.appendSecond(TAPE, [t], { tick: 0, ts: 1, frameJson: "first" });
    await repo.appendSecond(TAPE, [{ ...t, ts: 2_000, amountBase: "9" }], { tick: 0, ts: 2, frameJson: "second" });
    await repo.backfill([{ ...t, ts: 3_000, priceUsd: "2" }]);
    await repo.addGap({ tapeId: TAPE, fromTick: 3, toTick: 4, reason: "first" });
    await repo.addGap({ tapeId: TAPE, fromTick: 3, toTick: 9, reason: "second" });
    expect(await repo.trades(TAPE)).toEqual([t]);
    expect((await repo.frames(TAPE, 0, 0)).map((f) => f.frameJson)).toEqual(["first"]);
    expect(await repo.gaps(TAPE)).toEqual([{ tapeId: TAPE, fromTick: 3, toTick: 4, reason: "first" }]);
  });

  it("counts garbage as rejected and writes none of it", async () => {
    const { r } = newRecorder();
    for (const bad of ["nope", "{}", '{"c":"G2"}', '{"c":"G2","n":"solana","pa":"' + P1 + '","tx":"t","ty":"b","to":-5,"toq":1,"vo":1,"pu":1,"t":1}']) r.onMessage(bad);
    await r.onSecond(0, true);
    expect(r.stats.rejected).toBe(4);
    expect(await repo.trades(TAPE)).toEqual([]);
  });

  it("anchors from token balances, or from a 50/50 USD split flagged approximate", () => {
    const p = POOLS[0];
    if (p === undefined) throw new Error("pool");
    const exact = anchorFrom(p, details(true));
    expect([exact?.reserveBase, exact?.reserveQuote, exact?.fromUsdSplit]).toEqual([100_000n * 10n ** 6n, 1_000n * 10n ** 9n, false]);
    // $400k: $200k each side; base at $2 is 100,000 tokens, quote at $200 is 1,000 tokens.
    const split = anchorFrom(p, details(false));
    expect([split?.reserveBase, split?.reserveQuote, split?.fromUsdSplit]).toEqual([100_000n * 10n ** 6n, 1_000n * 10n ** 9n, true]);
    // Micro-USDC per quote base unit: $200 per token with 9 decimals.
    expect(split?.quoteUsd).toEqual({ num: 200_000_000n, den: 1_000_000_000n });
  });

  it("drops the quietest pool when the month's projection passes the budget (MN-TR-4)", async () => {
    const { r } = newRecorder();
    const busy = new Recorder({ tapeId: TAPE, pools: POOLS, repo, clock: fixedClock(0), monthlyBudgetTenths: 0n, onFrame: () => Promise.resolve() });
    for (let i = 0; i < 5; i += 1) busy.onMessage(JSON.stringify({ c: "G2", n: "solana", pa: P1, tx: `t${i}`, ty: "b", to: 1, toq: 1, vo: 1, pu: 1, t: 1 }));
    busy.onMessage(JSON.stringify({ c: "G2", n: "solana", pa: P2, tx: "u", ty: "b", to: 1, toq: 1, vo: 1, pu: 1, t: 1 }));
    expect(busy.checkBudget().drop).toEqual([P2, P1]);
    expect(busy.activePools()).toEqual([]);
    expect(r.checkBudget().drop).toEqual([]);
  });
});
