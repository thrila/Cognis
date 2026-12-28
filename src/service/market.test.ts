import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sqliteDb } from "../../test/sqlite-db.js";
import { bar } from "../../test/fixtures.js";
import { encodeFrame } from "../core/tape-codec.js";
import type { TapeFrame } from "../core/tape.js";
import { newTapeFrameDao } from "../dao/tape-frames.js";
import { newTapePoolNameDao } from "../dao/tape-pool-names.js";
import { PoolId, Ratio } from "../model/units.js";
import { newTapeRepository } from "../repository/catalog.js";
import { newRecordingRepository, type PoolNameRow } from "../repository/recording.js";
import { newMarketService } from "./market.js";

// MN-TR-8: list_pools gives each pool the name stored for that pool on that tape, and null
// when none was stored. Reference model: a plain map from (tape, pool) to the first name
// written. Both tapes share pool addresses with different names, so reading the wrong tape's
// or the wrong pool's name is caught.

const ADDRESSES = [
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "A8VhhAW1csun1CSdoeRYH8giZu8ZU8h4Swdj9cbjVGuP",
  "BRYMedvYCpZtps3xdzrU3dWsi37eTZeqw6bZkAWvGNWU",
  "4P1nKjnW8enijMRD7r9ueJT4ZuKrfRddC7K5boqTdyUy",
].map((a) => PoolId.parse(a));

const OLD = "tape_oldoldoldo";
const NEW = "tape_newnewnewn";

const symbol = fc.string({ minLength: 1, maxLength: 100 });
const nameArb = fc.record({ baseSymbol: symbol, quoteSymbol: symbol, dex: fc.constantFrom("raydium", "pumpswap") });
const namesArb = (tape: string): fc.Arbitrary<PoolNameRow[]> =>
  fc.uniqueArray(fc.constantFrom(...ADDRESSES), { maxLength: ADDRESSES.length }).chain((pools) =>
    fc.tuple(...pools.map((p) => nameArb.map((n): PoolNameRow => ({ tapeId: tape, poolAddress: p, ...n })))),
  );

const frame = (pools: readonly PoolId[], tick: number): TapeFrame => ({ tick, solUsd: Ratio.parse({ num: 1n, den: 5_000n }), bars: pools.map((p) => bar(p, tick, 1_000_000n, 1_000_000n)) });

describe("pool names in list_pools", () => {
  it("are the names stored for that pool on the newest tape, or null", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.constantFrom(...ADDRESSES), { minLength: 1, maxLength: ADDRESSES.length }),
        namesArb(NEW),
        namesArb(OLD),
        fc.array(nameArb, { maxLength: 3 }),
        async (pools, newNames, oldNames, rewrites) => {
          const db = sqliteDb();
          try {
            const rec = newRecordingRepository(db);
            const row = (id: string, startedAt: number) => ({ id, name: id, poolAddresses: pools, tickSeconds: 1, startedAt, endedAt: null, status: "recording" as const, r2Key: null });
            await rec.start(row(OLD, 0), oldNames);
            await rec.start(row(NEW, 1_000), newNames);
            // A second write for a stored (tape, pool) keeps the first (MN-TR-1).
            const names = newTapePoolNameDao(db);
            const first = newNames[0];
            if (first !== undefined) await db.batch(rewrites.map((r) => names.insert({ ...first, ...r })));
            const frames = newTapeFrameDao(db);
            await frames.insert(OLD, { tick: 0, ts: 0, frameJson: encodeFrame(frame(pools, 0)) }).run();
            await frames.insert(NEW, { tick: 0, ts: 0, frameJson: encodeFrame(frame(pools, 0)) }).run();

            const model = new Map(newNames.map((n) => [n.poolAddress, n]));
            const got = await newMarketService(newTapeRepository(db)).listPools();
            expect(got.map((p) => p.pool)).toEqual([...pools]);
            for (const p of got) {
              const want = model.get(p.pool);
              expect(p.tape).toBe(NEW);
              expect({ base: p.base_symbol, quote: p.quote_symbol, dex: p.dex }).toEqual(
                want === undefined ? { base: null, quote: null, dex: null } : { base: want.baseSymbol, quote: want.quoteSymbol, dex: want.dex },
              );
            }
          } finally {
            db.close();
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("starts no tape when one of its names cannot be stored", async () => {
    const db = sqliteDb();
    try {
      const rec = newRecordingRepository(db);
      const bad: PoolNameRow = { tapeId: NEW, poolAddress: ADDRESSES[0] ?? "", baseSymbol: "", quoteSymbol: "SOL", dex: "raydium" };
      await expect(rec.start({ id: NEW, name: "t", poolAddresses: [], tickSeconds: 1, startedAt: 0, endedAt: null, status: "recording", r2Key: null }, [bad])).rejects.toThrow();
      expect(await rec.tape(NEW)).toBeNull();
    } finally {
      db.close();
    }
  });
});

describe("a pool's recorded prices", () => {
  // Every reading of that pool on that tape, in order, on whole seconds: a chart takes no fractions.
  it("are its newest readings, whatever moment the tape began", async () => {
    const db = sqliteDb();
    const [mine, other] = ADDRESSES;
    if (mine === undefined || other === undefined) throw new Error("pools");
    await newRecordingRepository(db).start({ id: NEW, name: "n", poolAddresses: [mine, other], tickSeconds: 1, startedAt: 1_795_000_000_123, endedAt: null, status: "recording", r2Key: null }, []);
    for (const t of [0, 1, 2, 3]) await db.batch([newTapeFrameDao(db).insert(NEW, { tick: t, ts: t, frameJson: encodeFrame(frame(t === 2 ? [other] : [mine, other], t)) })]);
    const market = newMarketService(newTapeRepository(db));
    const got = await market.prices(mine, NEW, 3);
    if (!got.ok) throw new Error("prices");
    expect(got.value.points.map((p) => p[0])).toEqual([1_795_000_001_000, 1_795_000_003_000]);
    expect(got.value.points.every((p) => p[1] > 0 && p[2] > 0)).toBe(true);
    expect((await market.prices("nope", NEW, 3)).ok).toBe(false);
    expect((await market.prices(mine, OLD, 3)).ok).toBe(false);
    expect(await market.prices(mine, null, 3)).toEqual(got);
    db.close();
  });
});
