import fc from "fast-check";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deliveries, planArb, type TrueSwap } from "../../test/fake-coingecko.js";
import { P1, P2 } from "../../test/fixtures.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { Bps, PoolId } from "../model/units.js";
import { fixedClock } from "../platform/clock.js";
import { newTapePoolNameDao } from "../dao/tape-pool-names.js";
import { newRecordingRepository, type RecordingRepository } from "../repository/recording.js";
import { MAX_SUBSCRIPTIONS_PER_CHANNEL } from "./credits.js";
import type { RecorderPool } from "./recorder.js";
import { backoffMs, BACKOFF_MAX_MS, poolsFrame, RecorderSession, restTrades, SILENCE_MS, subscribeFrame, TRADES_PAGE, type StreamHandlers, type StreamPort } from "./session.js";
import { restSwapIndex } from "./trade-key.js";

// The live session end to end over SQLite: a fake socket server that drops connections and
// refuses reconnects on command, a fake REST API serving the truth, and the clock moved by
// hand. Checks MN-TR-5 (every true trade once), MN-TR-6 (every down second is a gap), MN-TR-7
// and the wire frames the docs describe.

const TAPE = "tape_bbbbbbbbbb";
const POOLS: RecorderPool[] = [
  { pool: P1, network: "solana", baseDecimals: 6, quoteDecimals: 9, feeBps: Bps.parse(25), quoteIsSol: true },
  { pool: P2, network: "solana", baseDecimals: 9, quoteDecimals: 6, feeBps: Bps.parse(30), quoteIsSol: false },
];

const details = (address: string) => ({
  data: {
    id: `solana_${address}`,
    attributes: {
      address,
      name: "X / Y",
      base_token_price_usd: "2",
      quote_token_price_usd: "200",
      base_token_price_quote_token: "0.01",
      reserve_in_usd: "400000",
      base_token_balance: "100000",
      quote_token_balance: "1000",
      volume_usd: { m5: "1", h1: "2", h24: "3" },
      transactions: { m5: { buys: 1, sells: 1 }, h1: { buys: 1, sells: 1 }, h24: { buys: 1, sells: 1 } },
    },
    relationships: { base_token: { data: { id: "a" } }, quote_token: { data: { id: "b" } }, dex: { data: { id: "raydium" } } },
  },
});

const restTradeOf = (s: TrueSwap) => ({
  attributes: {
    tx_hash: s.txHash,
    kind: s.side,
    from_token_amount: s.side === "buy" ? s.quote : s.base,
    to_token_amount: s.side === "buy" ? s.base : s.quote,
    price_from_in_usd: "1",
    price_to_in_usd: "1",
    block_timestamp: new Date(s.second * 1000).toISOString(),
  },
});

interface FakeConn {
  readonly h: StreamHandlers;
  readonly sent: string[];
  closed: boolean;
}

class FakeServer implements StreamPort {
  accepting = true;
  readonly conns: FakeConn[] = [];
  open(h: StreamHandlers): Promise<{ send(text: string): void; close(): void }> {
    if (!this.accepting) return Promise.reject(new Error("refused"));
    const c: FakeConn = { h, sent: [], closed: false };
    this.conns.push(c);
    return Promise.resolve({
      send: (text) => {
        c.sent.push(text);
        const m: unknown = JSON.parse(text);
        // Confirm each subscription, as the server does.
        if (typeof m === "object" && m !== null && "command" in m && m.command === "subscribe" && "identifier" in m) c.h.message(JSON.stringify({ identifier: m.identifier, type: "confirm_subscription" }));
      },
      close: () => void (c.closed = true),
    });
  }
  live(): FakeConn[] {
    return this.conns.filter((c) => !c.closed);
  }
  dropAll(): void {
    for (const c of this.live()) {
      c.closed = true;
      c.h.closed();
    }
  }
}

let db: TestDb;
let repo: RecordingRepository;
beforeEach(() => {
  db = sqliteDb();
  repo = newRecordingRepository(db);
});
afterEach(() => db.close());

const setup = (swaps: readonly TrueSwap[] = []) => {
  const clock = fixedClock(0);
  const server = new FakeServer();
  const blobs = new Map<string, string>();
  const live: number[] = [];
  const restCalls: string[] = [];
  const deps = {
    config: { tapeId: TAPE, name: "test", pools: POOLS, startedAt: 0, monthlyBudgetTenths: 10n ** 15n },
    repo,
    stream: server,
    rest: {
      get: (path: string): Promise<unknown> => {
        restCalls.push(path);
        const pool = POOLS.find((p) => path.includes(p.pool));
        if (pool === undefined) return Promise.reject(new Error("404"));
        // REST knows a trade once its second has started.
        if (path.endsWith("/trades")) return Promise.resolve({ data: swaps.filter((s) => s.pool === pool.pool && s.second * 1000 <= clock.now()).map(restTradeOf) });
        return Promise.resolve(details(pool.pool));
      },
    },
    blobs: { put: (k: string, t: string) => Promise.resolve(void blobs.set(k, t)), get: (k: string) => Promise.resolve(blobs.get(k) ?? null) },
    clock,
    live: (_tape: string, frames: readonly { tick: number }[], index: number) => Promise.resolve(void live.push(frames[index]?.tick ?? -1)),
    log: () => undefined,
  };
  return { clock, server, blobs, live, restCalls, deps };
};

const begin = async (deps: Parameters<typeof RecorderSession.begin>[0]): Promise<RecorderSession> => {
  const s = await RecorderSession.begin(deps);
  if (s === "done") throw new Error("tape already done");
  await s.idle();
  return s;
};

/** Moves the clock to `ms` and lets the alarm fire. */
const alarmAt = async (s: RecorderSession, clock: ReturnType<typeof fixedClock>, ms: number): Promise<void> => {
  clock.advance(ms - clock.now());
  await s.tick();
  await s.idle();
};

describe("recorder session under a faulty stream", () => {
  it("stores every true trade once, writes a frame for every watched second, and a gap for every down one", async () => {
    await fc.assert(
      fc.asyncProperty(planArb([P1, P2]), async (plan) => {
        await db.batch([db.prepare("DELETE FROM trades"), db.prepare("DELETE FROM tape_frames"), db.prepare("DELETE FROM tape_gaps"), db.prepare("DELETE FROM tapes")]);
        const { clock, server, blobs, live, deps } = setup(plan.swaps);
        const s = await begin(deps);
        const sent = deliveries(plan);
        for (let second = 0; second < plan.seconds; second += 1) {
          clock.advance(second * 1000 + 10 - clock.now());
          server.accepting = !plan.down.has(second);
          if (plan.down.has(second)) server.dropAll();
          for (const m of sent[second] ?? []) for (const c of server.live()) c.h.message(m);
          await alarmAt(s, clock, (second + 1) * 1000 + 50);
        }
        server.accepting = true;
        const done = await s.stop();
        expect(done.kind).toBe("done");

        // MN-TR-5: exactly the true swaps, once each.
        const stored = (await repo.trades(TAPE)).map((t) => `${t.poolAddress}|${t.txHash}|${t.swapIndex}`).sort();
        expect(stored).toEqual(plan.swaps.map((w) => `${w.pool}|${w.txHash}|${restSwapIndex(w.side, w.base, w.quote) ?? -1}`).sort());

        // MN-TR-2: one frame per second, in order, each handed to live watches once.
        const frames = await repo.frames(TAPE, 0, plan.seconds);
        expect(frames.map((f) => f.tick)).toEqual(Array.from({ length: plan.seconds }, (_, i) => i));
        expect(live).toEqual(frames.map((f) => f.tick));
        expect(blobs.get(`tapes/${TAPE}.jsonl`)?.split("\n").length).toBe(plan.seconds);

        // MN-TR-6: every down second is in exactly one gap, and every gap starts with a
        // second the socket really was down (the rest is the reconnect backoff).
        const gaps = await repo.gaps(TAPE);
        for (const second of plan.down) expect(gaps.filter((g) => g.fromTick <= second && second <= g.toTick).length).toBe(1);
        for (const g of gaps) expect(plan.down.has(g.fromTick)).toBe(true);
        for (let i = 1; i < gaps.length; i += 1) expect((gaps[i]?.fromTick ?? 0) > (gaps[i - 1]?.toTick ?? 0)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("subscribes three channels and sets its pools after each confirmation, never past 100 per channel", async () => {
    const { server, deps } = setup();
    await begin(deps);
    const sent = server.conns[0]?.sent ?? [];
    expect(sent.slice(0, 3)).toEqual([
      '{"command":"subscribe","identifier":"{\\"channel\\":\\"OnchainTrade\\"}"}',
      '{"command":"message","identifier":"{\\"channel\\":\\"OnchainTrade\\"}","data":"{\\"network_id:pool_addresses\\":[\\"solana:' + P1 + '\\",\\"solana:' + P2 + '\\"],\\"action\\":\\"set_pools\\"}"}',
      subscribeFrame("OnchainOHLCV"),
    ]);
    expect(sent).toContain(poolsFrame("OnchainOHLCV", POOLS, "set_pools"));
    expect(sent).toContain(poolsFrame("OnchainPoolStats", POOLS, "set_pools"));
    expect(poolsFrame("OnchainOHLCV", POOLS, "set_pools")).toContain('\\"interval\\":\\"1s\\",\\"token\\":\\"base\\"');
  });

  it("splits more than 100 pools across sockets (MN-TR-7)", async () => {
    const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    const idOf = (i: number) => PoolId.parse("1".repeat(30) + (B58[Math.floor(i / 58)] ?? "1") + (B58[i % 58] ?? "1"));
    const base = POOLS[1];
    if (base === undefined) throw new Error("pool");
    const many: RecorderPool[] = Array.from({ length: 250 }, (_, i) => ({ ...base, pool: idOf(i) }));
    const { server, deps } = setup();
    await begin({ ...deps, config: { ...deps.config, pools: many } });
    expect(server.conns.length).toBe(3);
    const MAX = MAX_SUBSCRIPTIONS_PER_CHANNEL;
    const Frame = z.object({ data: z.string() });
    const Data = z.object({ "network_id:pool_addresses": z.array(z.string()) });
    const perSocket = server.conns.map((c) =>
      c.sent.filter((t) => t.includes("set_pools")).map((t) => Data.parse(JSON.parse(Frame.parse(JSON.parse(t)).data))["network_id:pool_addresses"].length),
    );
    expect(perSocket).toEqual([
      [MAX, MAX, MAX],
      [MAX, MAX, MAX],
      [50, 50, 50],
    ]);
  });

  it("backs off exponentially, capped at a minute", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000 }), (n) => {
        expect(backoffMs(n + 1)).toBeGreaterThanOrEqual(backoffMs(n));
        expect(backoffMs(n)).toBeLessThanOrEqual(BACKOFF_MAX_MS);
      }),
    );
    expect([1, 2, 3, 7, 50].map(backoffMs)).toEqual([1_000, 2_000, 4_000, 60_000, 60_000]);
  });

  it("maps REST trades: a buy takes quote and gives base, a sell the reverse; only the tape's window", () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const row = (kind: "buy" | "sell", ms: number) => ({ attributes: { tx_hash: "t", kind, from_token_amount: "1", to_token_amount: "2", price_from_in_usd: "3", price_to_in_usd: "4", block_timestamp: at(ms) } });
    expect(restTrades({ data: [row("buy", 1_000), row("sell", 2_000), row("buy", 999), row("buy", 3_000)] }, 1_000, 3_000)).toEqual([
      { txHash: "t", side: "buy", baseAmount: "2", quoteAmount: "1", priceUsd: "4", ts: 1_000 },
      { txHash: "t", side: "sell", baseAmount: "1", quoteAmount: "2", priceUsd: "3", ts: 2_000 },
    ]);
  });

  it("treats a silent socket as down, reconnects, and backfills its pools", async () => {
    const swap: TrueSwap = { pool: P1, second: 3, txHash: "tx_silent", side: "buy", base: "5", quote: "7" };
    const { clock, server, restCalls, deps } = setup([swap]);
    const s = await begin(deps);
    // Keep it alive with pings for 2 s, then say nothing: the swap at second 3 is never sent.
    for (let t = 0; t < 2; t += 1) {
      for (const c of server.live()) c.h.message('{"type":"ping"}');
      await alarmAt(s, clock, (t + 1) * 1000 + 50);
    }
    const silentUntil = Math.ceil(SILENCE_MS / 1000) + 3;
    for (let t = 2; t < silentUntil; t += 1) await alarmAt(s, clock, (t + 1) * 1000 + 50);
    expect(server.conns.length).toBe(2);
    expect(server.conns[0]?.closed).toBe(true);
    for (let t = silentUntil; t < silentUntil + 3; t += 1) {
      for (const c of server.live()) c.h.message('{"type":"ping"}');
      await alarmAt(s, clock, (t + 1) * 1000 + 50);
    }
    expect(restCalls.filter((p) => p.endsWith("/trades")).length).toBe(2);
    expect((await repo.trades(TAPE)).map((t) => t.txHash)).toEqual(["tx_silent"]);
    expect((await repo.gaps(TAPE)).length).toBe(1);
  });

  it("writes no frame for seconds a late alarm missed, only a gap", async () => {
    const { clock, deps } = setup();
    const s = await begin(deps);
    await alarmAt(s, clock, 1_050);
    await alarmAt(s, clock, 5_050);
    await alarmAt(s, clock, 6_050);
    expect((await repo.frames(TAPE, 0, 10)).map((f) => f.tick)).toEqual([0, 4, 5]);
    expect(await repo.gaps(TAPE)).toEqual([{ tapeId: TAPE, fromTick: 1, toTick: 3, reason: "recorder late" }]);
  });

  it("resumes a tape after a restart with the missed seconds as one gap and no frames", async () => {
    const { clock, deps } = setup();
    const first = await begin(deps);
    for (let t = 0; t < 3; t += 1) await alarmAt(first, clock, (t + 1) * 1000 + 50);
    // The object is evicted: the first session is gone without stop().
    clock.advance(10_000);
    const second = await begin(deps);
    await alarmAt(second, clock, clock.now() + 1_000);
    const frames = (await repo.frames(TAPE, 0, 100)).map((f) => f.tick);
    expect(frames).toEqual([0, 1, 2, 13]);
    expect(await repo.gaps(TAPE)).toEqual([{ tapeId: TAPE, fromTick: 3, toTick: 12, reason: "recorder restarted" }]);
    expect((await second.stop()).kind).toBe("done");
    expect(await RecorderSession.begin(deps)).toBe("done");
  });

  it("stores each named pool's name with the tape it starts, and none for an unnamed pool (MN-TR-8)", async () => {
    const { deps } = setup();
    const [first, second] = POOLS;
    if (first === undefined || second === undefined) throw new Error("fixture needs two pools");
    const named = [{ ...first, name: { base: "BONK", quote: "SOL", dex: "raydium" } }, second];
    const s = await begin({ ...deps, config: { ...deps.config, pools: named } });
    expect(await newTapePoolNameDao(db).listByTape(TAPE)).toEqual([{ tapeId: TAPE, poolAddress: first.pool, baseSymbol: "BONK", quoteSymbol: "SOL", dex: "raydium" }]);
    expect((await s.stop()).kind).toBe("done");
  });

  it("unsets the pools the credit budget drops (MN-TR-4)", async () => {
    const { clock, server, deps } = setup();
    const s = await begin({ ...deps, config: { ...deps.config, monthlyBudgetTenths: 0n } });
    for (let t = 0; t <= 61; t += 1) {
      for (const c of server.live()) c.h.message(JSON.stringify({ c: "G2", n: "solana", pa: P1, tx: `t${String(t)}`, ty: "b", to: 1, toq: 1, vo: 1, pu: 1, t: t * 1000 + 1 }));
      await alarmAt(s, clock, (t + 1) * 1000 + 50);
    }
    // P1 sent every message; P2 sent none, so dropping it would save nothing.
    expect(s.status().pools).toEqual([P2]);
    const unset = (server.conns[0]?.sent ?? []).filter((t) => t.includes("unset_pools"));
    expect(unset).toEqual(["OnchainTrade", "OnchainOHLCV", "OnchainPoolStats"].map((ch) => poolsFrame(ch, POOLS.slice(0, 1), "unset_pools")));
  });
});

describe("recorder session polling REST (Demo key)", () => {
  const swapKey = (s: TrueSwap): string => `${s.pool}|${s.txHash}|${restSwapIndex(s.side, s.base, s.quote) ?? -1}`;

  /** A polling session whose trade polls fail while `failing()` says so. */
  const pollSetup = (swaps: readonly TrueSwap[], failing: (ms: number) => boolean, page?: (pool: string, ms: number) => unknown) => {
    const base = setup(swaps);
    const returned = new Set<string>();
    const failedAt: number[] = [];
    const deps = {
      ...base.deps,
      config: { ...base.deps.config, source: "poll" as const },
      rest: {
        get: (path: string): Promise<unknown> => {
          const now = base.clock.now();
          if (path.endsWith("/trades")) {
            if (failing(now)) {
              failedAt.push(now);
              return Promise.reject(new Error("429"));
            }
            const pool = POOLS.find((p) => path.includes(p.pool));
            if (page !== undefined && pool !== undefined) return Promise.resolve(page(pool.pool, now));
            for (const s of swaps) if (s.pool === pool?.pool && s.second * 1000 <= now) returned.add(swapKey(s));
          }
          return base.deps.rest.get(path);
        },
      },
    };
    return { ...base, deps, returned, failedAt };
  };

  it("counts every polled trade into the frames exactly once, stores every true trade once, and makes each failed poll's second a gap", async () => {
    await fc.assert(
      fc.asyncProperty(planArb([P1, P2]), fc.uniqueArray(fc.integer({ min: 0, max: 40 }), { maxLength: 15 }), async (plan, bad) => {
        await db.batch([db.prepare("DELETE FROM trades"), db.prepare("DELETE FROM tape_frames"), db.prepare("DELETE FROM tape_gaps"), db.prepare("DELETE FROM tapes")]);
        const failing = new Set(bad);
        let stopping = false;
        const { clock, server, deps, returned, failedAt } = pollSetup(plan.swaps, (ms) => !stopping && failing.has(Math.floor(ms / 1000)));
        const s = await begin(deps);
        for (let second = 0; second < plan.seconds; second += 1) await alarmAt(s, clock, (second + 1) * 1000 + 50);
        const before = s.status();

        // No socket is ever opened, and a trade seen in two polls counts once.
        expect(server.conns).toEqual([]);
        expect(before.trades).toBe(returned.size);

        // Each failed poll makes a gap of the second its reply lands in: the one it was sent in,
        // or the next if the reply comes back after that second closed. Polled trades land the
        // same way, so that is the bar missing them (session.ts, tick()).
        const gaps = await repo.gaps(TAPE);
        const failedGap = (t: number): boolean => gaps.some((g) => g.fromTick <= t && t <= g.toTick && g.reason === "trade poll failed");
        for (const f of failedAt) {
          const t = Math.floor(f / 1000);
          if (t + 1 > before.lastTick) continue;
          expect(failedGap(t) || failedGap(t + 1)).toBe(true);
        }

        stopping = true;
        expect((await s.stop()).kind).toBe("done");
        // MN-TR-5: the final backfill uses the same key, so every true trade is stored once.
        const stored = (await repo.trades(TAPE)).map((t) => `${t.poolAddress}|${t.txHash}|${t.swapIndex}`).sort();
        expect(stored).toEqual(plan.swaps.map(swapKey).sort());
      }),
      { numRuns: 100 },
    );
  });

  // Shrunk from seed 2041230628: a poll sent in second 15 failed and its reply landed after
  // second 15 had closed, so the gap is second 16. Kept as an example so it runs every time.
  it("puts a failed poll's gap in the second its reply lands in", async () => {
    await db.batch([db.prepare("DELETE FROM trades"), db.prepare("DELETE FROM tape_frames"), db.prepare("DELETE FROM tape_gaps"), db.prepare("DELETE FROM tapes")]);
    const { clock, deps, failedAt } = pollSetup([], (ms) => Math.floor(ms / 1000) === 15);
    const s = await begin(deps);
    for (let second = 0; second < 18; second += 1) await alarmAt(s, clock, (second + 1) * 1000 + 50);
    expect(failedAt.length).toBeGreaterThan(0);
    const gaps = (await repo.gaps(TAPE)).filter((g) => g.reason === "trade poll failed");
    expect(gaps.some((g) => g.fromTick <= 16 && 15 <= g.toTick)).toBe(true);
    expect(gaps.every((g) => g.fromTick >= 15 && g.toTick <= 16)).toBe(true);
  });

  it("polls trades every 15 s and anchors every 60 s: 5 calls a minute per pool", async () => {
    const { clock, deps, restCalls } = pollSetup([], () => false);
    const s = await begin(deps);
    for (let t = 0; t < 120; t += 1) await alarmAt(s, clock, (t + 1) * 1000 + 50);
    // Two minutes from the start: trades at 0 s and then every 15 s (9), anchors at 0 and 60 s.
    expect(restCalls.filter((p) => p.endsWith("/trades")).length).toBe(9 * POOLS.length);
    expect(restCalls.filter((p) => !p.endsWith("/trades")).length).toBe(2 * POOLS.length);
  });

  it("a full page of trades that does not reach back to the last poll makes the second a gap", async () => {
    const full = (pool: string, ms: number) => ({
      data: Array.from({ length: TRADES_PAGE }, (_, i) => restTradeOf({ pool: PoolId.parse(pool), second: Math.floor(ms / 1000), txHash: `tx${String(ms)}_${String(i)}`, side: "buy", base: "1", quote: "1" })),
    });
    const { clock, deps } = pollSetup([], () => false, full);
    const s = await begin(deps);
    for (let t = 0; t < 20; t += 1) await alarmAt(s, clock, (t + 1) * 1000 + 50);
    const gaps = await repo.gaps(TAPE);
    expect(gaps.map((g) => g.reason)).toContain("trade poll may have missed trades");
    // The first poll at 0 ms reaches back to the tape's start, so it is complete.
    expect(gaps.every((g) => g.fromTick > 0)).toBe(true);
  });

  it("takes the rolling volumes from the anchors when polling", async () => {
    const { clock, deps } = pollSetup([], () => false);
    const s = await begin(deps);
    await alarmAt(s, clock, 1_050);
    const [frame] = await repo.frames(TAPE, 0, 1);
    const bar = z
      .object({ bars: z.array(z.object({ volume1hUsd: z.unknown(), volume24hUsd: z.unknown() })) })
      .parse(JSON.parse(frame?.frameJson ?? "{}")).bars[0];
    // details() gives h1 = 2 and h24 = 3.
    expect(bar).toEqual({ volume1hUsd: { num: "2", den: "1" }, volume24hUsd: { num: "3", den: "1" } });
  });
});
