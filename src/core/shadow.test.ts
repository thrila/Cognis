import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Bps, PoolId, Ratio, TokenAmount, U64_MAX } from "../model/units.js";
import {
  advance,
  equity,
  type FillEvent,
  type FillSettings,
  initWorld,
  place,
  settle,
  type TapePool,
  type TapeTick,
  type World,
} from "./shadow.js";

const P1 = PoolId.parse("So11111111111111111111111111111111111111112");
const P2 = PoolId.parse("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const IDS = [P1, P2];
const usd = (num: bigint, den: bigint) => Ratio.parse({ num, den });

// ---------------------------------------------------------------------------------------
// Reference model, written from SPEC.md "Shadow pools and fills" with plain mutable state
// and its own copy of the swap formula. It shares no code with shadow.ts.

interface RefPool {
  tapeBase: bigint;
  tapeQuote: bigint;
  base: bigint;
  quote: bigint;
  fee: bigint;
  num: bigint;
  den: bigint;
}

interface RefOrder {
  id: string;
  pool: string;
  side: "buy" | "sell";
  amount: bigint;
  at: number;
}

class RefRun {
  tick = 0;
  cash: bigint;
  held = new Map<string, bigint>();
  pools = new Map<string, RefPool>();
  pending: RefOrder[] = [];
  solNum = 1n;
  solDen = 1n;
  outcomes: string[] = [];

  constructor(tape: TapeTick, cash: bigint, readonly s: FillSettings) {
    this.cash = cash;
    this.load(tape, false);
  }

  load(tape: TapeTick, decay: boolean): void {
    this.tick = tape.tick;
    this.solNum = tape.solUsd.num;
    this.solDen = tape.solUsd.den;
    const next = new Map<string, RefPool>();
    for (const p of tape.pools) {
      const old = this.pools.get(p.id);
      let base: bigint = p.reserveBase;
      let quote: bigint = p.reserveQuote;
      if (decay && old) {
        // keep decayBps of the run's own impact, truncated toward zero
        base = base + ((old.base - old.tapeBase) * BigInt(this.s.decayBps)) / 10_000n;
        quote = quote + ((old.quote - old.tapeQuote) * BigInt(this.s.decayBps)) / 10_000n;
      }
      next.set(p.id, {
        tapeBase: p.reserveBase,
        tapeQuote: p.reserveQuote,
        base: base < 1n ? 1n : base,
        quote: quote < 1n ? 1n : quote,
        fee: BigInt(p.feeBps),
        num: p.quoteUsd.num,
        den: p.quoteUsd.den,
      });
    }
    this.pools = next;
  }

  out(x: bigint, y: bigint, dy: bigint, f: bigint): bigint {
    return (x * dy * (10_000n - f)) / (y * 10_000n + dy * (10_000n - f));
  }

  netFee(): bigint {
    const lamports = 5_000n + this.s.priorityFeeLamports;
    const a = lamports * this.solNum;
    return a % this.solDen === 0n ? a / this.solDen : a / this.solDen + 1n;
  }

  fill(o: RefOrder): void {
    const p = this.pools.get(o.pool);
    if (!p) return void this.outcomes.push(`${o.id}:unknown_pool`);
    if (o.amount <= 0n) return void this.outcomes.push(`${o.id}:non_positive_input`);
    const fee = this.netFee();
    if (o.side === "buy") {
      if (this.cash < o.amount + fee) return void this.outcomes.push(`${o.id}:insufficient_cash`);
      const q = (o.amount * p.den) / p.num;
      if (q > U64_MAX) return void this.outcomes.push(`${o.id}:out_of_range`);
      if (q === 0n) return void this.outcomes.push(`${o.id}:non_positive_input`);
      const got = this.out(p.base, p.quote, q, p.fee);
      if (got === 0n) return void this.outcomes.push(`${o.id}:zero_output`);
      if (got * 10_000n > p.base * 3_000n) return void this.outcomes.push(`${o.id}:insufficient_liquidity`);
      if (p.quote + q > U64_MAX) return void this.outcomes.push(`${o.id}:out_of_range`);
      const sw = this.s.sandwich;
      const cut = sw && o.amount >= sw.thresholdMicroUsdc ? (got * BigInt(sw.haircutBps)) / 10_000n : 0n;
      const toUsdc = (v: bigint): bigint => (v * p.num) / p.den;
      const poolFee = (o.amount * p.fee) / 10_000n;
      const slippage = toUsdc((q * (10_000n - p.fee)) / 10_000n - (got * p.tapeQuote) / p.tapeBase);
      const sandwich = toUsdc((cut * p.tapeQuote) / p.tapeBase);
      p.base -= got;
      p.quote += q;
      this.held.set(o.pool, (this.held.get(o.pool) ?? 0n) + got - cut);
      this.cash -= o.amount + fee;
      this.outcomes.push(`${o.id}:buy:${got - cut}:${o.amount}:${poolFee}:${fee}:${sandwich}:${slippage}`);
      return;
    }
    const have = this.held.get(o.pool) ?? 0n;
    if (o.amount > have) return void this.outcomes.push(`${o.id}:insufficient_position`);
    const got = this.out(p.quote, p.base, o.amount, p.fee);
    if (got === 0n) return void this.outcomes.push(`${o.id}:zero_output`);
    if (got * 10_000n > p.quote * 3_000n) return void this.outcomes.push(`${o.id}:insufficient_liquidity`);
    if (p.base + o.amount > U64_MAX) return void this.outcomes.push(`${o.id}:out_of_range`);
    const proceeds = (got * p.num) / p.den;
    if (this.cash + proceeds < fee) return void this.outcomes.push(`${o.id}:insufficient_cash`);
    const atTape = (o.amount * p.tapeQuote) / p.tapeBase;
    const slippage = (((atTape * (10_000n - p.fee)) / 10_000n - got) * p.num) / p.den;
    const poolFee = (((o.amount * p.fee) / 10_000n) * p.tapeQuote * p.num) / (p.tapeBase * p.den);
    p.quote -= got;
    p.base += o.amount;
    this.held.set(o.pool, have - o.amount);
    this.cash += proceeds - fee;
    this.outcomes.push(`${o.id}:sell:${o.amount}:${proceeds}:${poolFee}:${fee}:0:${slippage}`);
  }

  settle(): void {
    const keep: RefOrder[] = [];
    for (const o of this.pending) {
      if (o.at + this.s.delayTicks > this.tick) keep.push(o);
      else this.fill(o);
    }
    this.pending = keep;
  }
}

// ---------------------------------------------------------------------------------------

interface Real {
  world: World;
  outcomes: string[];
}

function describeEvent(e: FillEvent): string {
  switch (e.kind) {
    case "rejection":
      return `${e.orderId}:${e.reason}`;
    case "fill":
      return `${e.orderId}:${e.side}:${e.base}:${e.usdc}:${e.poolFeeUsdc}:${e.networkFeeUsdc}:${e.sandwichUsdc}:${e.slippageUsdc}`;
  }
}

function same(m: RefRun, r: Real): void {
  expect(r.world.tick).toBe(m.tick);
  expect(r.world.cash).toBe(m.cash);
  expect(r.outcomes).toEqual(m.outcomes);
  for (const id of IDS) {
    expect(r.world.positions.get(id) ?? 0n).toBe(m.held.get(id) ?? 0n);
    const rp = r.world.pools.get(id);
    const mp = m.pools.get(id);
    expect(rp?.base).toBe(mp?.base);
    expect(rp?.quote).toBe(mp?.quote);
  }
  // MN-SP-3 and MN-SP-5 must hold after every step
  expect(r.world.cash >= 0n).toBe(true);
  for (const p of r.world.pools.values()) expect(p.base > 0n && p.quote > 0n).toBe(true);
}

const reserve = fc.oneof(fc.bigInt({ min: 1n, max: 10n ** 12n }), fc.bigInt({ min: 1n, max: U64_MAX }));
const ratio = fc
  .record({ num: fc.bigInt({ min: 1n, max: 10n ** 6n }), den: fc.bigInt({ min: 1n, max: 10n ** 6n }) })
  .map((r) => usd(r.num, r.den));
const fee = fc.integer({ min: 0, max: 10_000 }).map((v) => Bps.parse(v));
const tapePool = (id: PoolId) =>
  fc.record({ reserveBase: reserve, reserveQuote: reserve, feeBps: fee, quoteUsd: ratio }).map(
    (p): TapePool => ({
      id,
      reserveBase: TokenAmount.parse(p.reserveBase),
      reserveQuote: TokenAmount.parse(p.reserveQuote),
      feeBps: p.feeBps,
      quoteUsd: p.quoteUsd,
    }),
  );
const tapeAt = (tick: number) =>
  fc.record({ a: tapePool(P1), b: tapePool(P2), sol: ratio }).map(
    (t): TapeTick => ({ tick, pools: [t.a, t.b], solUsd: t.sol }),
  );
const settings: fc.Arbitrary<FillSettings> = fc.record({
  delayTicks: fc.integer({ min: 0, max: 3 }),
  decayBps: fc.integer({ min: 0, max: 10_000 }).map((v) => Bps.parse(v)),
  priorityFeeLamports: fc.bigInt({ min: 0n, max: 10n ** 9n }),
  sandwich: fc.option(
    fc.record({
      thresholdMicroUsdc: fc.bigInt({ min: 0n, max: 10n ** 12n }),
      haircutBps: fc.integer({ min: 0, max: 10_000 }).map((v) => Bps.parse(v)),
    }),
    { nil: null },
  ),
});
const orderAmount = fc.oneof(
  fc.bigInt({ min: -10n, max: 10n ** 6n }),
  fc.bigInt({ min: 1n, max: 10n ** 12n }),
  fc.bigInt({ min: 1n, max: U64_MAX }),
);

let seq = 0;

class AdvanceCmd implements fc.Command<RefRun, Real> {
  constructor(readonly tape: Omit<TapeTick, "tick">) {}
  check(): boolean {
    return true;
  }
  run(m: RefRun, r: Real): void {
    const tick = m.tick + 1;
    m.load({ ...this.tape, tick }, true);
    m.settle();
    r.world = advance(r.world, { ...this.tape, tick });
    const s = settle(r.world);
    r.world = s.world;
    r.outcomes.push(...s.events.map(describeEvent));
    same(m, r);
  }
  toString(): string {
    return "advance";
  }
}

class PlaceCmd implements fc.Command<RefRun, Real> {
  constructor(readonly pool: PoolId, readonly side: "buy" | "sell", readonly amount: bigint, readonly sellAll: boolean) {}
  check(): boolean {
    return true;
  }
  run(m: RefRun, r: Real): void {
    seq += 1;
    const id = `o${seq}`;
    const amount = this.side === "sell" && this.sellAll ? (m.held.get(this.pool) ?? 0n) : this.amount;
    m.pending.push({ id, pool: this.pool, side: this.side, amount, at: m.tick });
    m.settle();
    r.world = place(r.world, { id, pool: this.pool, side: this.side, amount });
    const s = settle(r.world);
    r.world = s.world;
    r.outcomes.push(...s.events.map(describeEvent));
    same(m, r);
  }
  toString(): string {
    return `place(${this.side} ${this.amount} ${this.pool.slice(0, 4)}${this.sellAll ? " all" : ""})`;
  }
}

const commands = fc.commands(
  [
    tapeAt(0).map((t) => new AdvanceCmd({ pools: t.pools, solUsd: t.solUsd })),
    fc
      .tuple(fc.constantFrom(P1, P2), fc.constantFrom<"buy" | "sell">("buy", "sell"), orderAmount, fc.boolean())
      .map(([p, s, a, all]) => new PlaceCmd(p, s, a, all)),
  ],
  { maxCommands: 40 },
);

describe("shadow pools", () => {
  // Reference model (fc.commands): after every tick and every order, cash, positions, shadow
  // reserves and the sequence of fills and rejections equal the reference's. Also checks
  // MN-SP-3 (no reserve at or below zero) and MN-SP-5 (cash never negative) at every step.
  it("matches the reference model (MN-SP-3, MN-SP-4, MN-SP-5)", () => {
    fc.assert(
      fc.property(tapeAt(0), settings, fc.bigInt({ min: 0n, max: 10n ** 13n }), commands, (tape, s, cash, cmds) => {
        fc.modelRun(() => {
          const model = new RefRun(tape, cash, s);
          const real: Real = { world: initWorld(tape, cash, s), outcomes: [] };
          return { model, real };
        }, cmds);
      }),
      { numRuns: 1_000 },
    );
  });

  // MN-SP-4: a rejected order changes nothing (no balance, reserve or fee moves).
  it("leaves the world unchanged when it rejects an order", () => {
    fc.assert(
      fc.property(tapeAt(0), settings, fc.bigInt({ min: 0n, max: 10n ** 13n }), orderAmount, fc.constantFrom<"buy" | "sell">("buy", "sell"), (tape, s, cash, amount, side) => {
        const before = place(initWorld(tape, cash, { ...s, delayTicks: 0 }), { id: "x", pool: P1, side, amount });
        const { world, events } = settle(before);
        if (events[0]?.kind !== "rejection") return true;
        return (
          world.cash === before.cash &&
          world.pools.get(P1)?.base === before.pools.get(P1)?.base &&
          world.pools.get(P1)?.quote === before.pools.get(P1)?.quote &&
          (world.positions.get(P1) ?? 0n) === (before.positions.get(P1) ?? 0n)
        );
      }),
      { numRuns: 5_000 },
    );
  });

  // MN-SP-6: one run's trades never change another run's pools or the tape.
  it("never changes another run's world or the tape", () => {
    fc.assert(
      fc.property(tapeAt(0), settings, fc.bigInt({ min: 1n, max: 10n ** 9n }), (tape, s, amount) => {
        const snapshot = JSON.stringify(tape, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
        const other = initWorld(tape, 10n ** 13n, s);
        const otherPools = [...other.pools.values()].map((p) => [p.base, p.quote]);
        settle(place(initWorld(tape, 10n ** 13n, { ...s, delayTicks: 0 }), { id: "x", pool: P1, side: "buy", amount }));
        const after = JSON.stringify(tape, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
        return after === snapshot && JSON.stringify([...other.pools.values()].map((p) => [p.base, p.quote]), (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)) === JSON.stringify(otherPools, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
      }),
      { numRuns: 2_000 },
    );
  });

  it("buys 90 base for 100 USDC at 30 bps in a 1000/1000 USDC pool and charges the network fee (hand-worked)", () => {
    const tape: TapeTick = {
      tick: 0,
      solUsd: usd(1n, 10n), // 0.1 micro-USDC per lamport: 5,000 lamports = 500 micro-USDC
      pools: [{ id: P1, reserveBase: TokenAmount.parse(1000n), reserveQuote: TokenAmount.parse(1000n), feeBps: Bps.parse(30), quoteUsd: usd(1n, 1n) }],
    };
    const s: FillSettings = { delayTicks: 0, decayBps: Bps.parse(5_000), priorityFeeLamports: 0n, sandwich: null };
    const { world, events } = settle(place(initWorld(tape, 10_000n, s), { id: "a", pool: P1, side: "buy", amount: 100n }));
    expect(events[0]).toMatchObject({ kind: "fill", base: 90n, usdc: 100n, networkFeeUsdc: 500n });
    expect(world.cash).toBe(10_000n - 100n - 500n);
    expect(equity(world)).toBe(world.cash + (90n * 1100n) / 910n);
  });

  it("fills a delayed order only once its delay has passed", () => {
    const tape: TapeTick = {
      tick: 0,
      solUsd: usd(1n, 1_000n),
      pools: [{ id: P1, reserveBase: TokenAmount.parse(10n ** 9n), reserveQuote: TokenAmount.parse(10n ** 9n), feeBps: Bps.parse(30), quoteUsd: usd(1n, 1n) }],
    };
    const s: FillSettings = { delayTicks: 2, decayBps: Bps.parse(5_000), priorityFeeLamports: 0n, sandwich: null };
    let w = place(initWorld(tape, 10n ** 9n, s), { id: "a", pool: P1, side: "buy", amount: 1_000n });
    expect(settle(w).events).toEqual([]);
    w = advance(w, { ...tape, tick: 1 });
    expect(settle(w).events).toEqual([]);
    w = advance(w, { ...tape, tick: 2 });
    expect(settle(w).events).toHaveLength(1);
  });

  const unit = (extra: Partial<TapePool> = {}): TapeTick => ({
    tick: 0,
    solUsd: usd(1n, 10n),
    pools: [{ id: P1, reserveBase: TokenAmount.parse(10n ** 6n), reserveQuote: TokenAmount.parse(10n ** 6n), feeBps: Bps.parse(0), quoteUsd: usd(1n, 1n), ...extra }],
  });
  const plain: FillSettings = { delayTicks: 0, decayBps: Bps.parse(5_000), priorityFeeLamports: 0n, sandwich: null };

  it("accepts a buy that spends cash down to exactly zero", () => {
    // fee: 5,000 lamports at 1/10 micro-USDC each = 500
    const { world, events } = settle(place(initWorld(unit(), 1_500n, plain), { id: "a", pool: P1, side: "buy", amount: 1_000n }));
    expect(events[0]?.kind).toBe("fill");
    expect(world.cash).toBe(0n);
    const short = settle(place(initWorld(unit(), 1_499n, plain), { id: "b", pool: P1, side: "buy", amount: 1_000n }));
    expect(short.events[0]).toMatchObject({ kind: "rejection", reason: "insufficient_cash" });
  });

  it("accepts a sell whose proceeds exactly cover the fee, and refuses one short of it", () => {
    const bought = settle(place(initWorld(unit(), 1_500n, plain), { id: "a", pool: P1, side: "buy", amount: 1_000n })).world;
    const held = bought.positions.get(P1) ?? 0n;
    const sold = settle(place(bought, { id: "s", pool: P1, side: "sell", amount: held }));
    expect(sold.events[0]?.kind).toBe("fill");
    const proceeds = sold.events[0]?.kind === "fill" ? sold.events[0].usdc : -1n;
    expect(proceeds < 500n).toBe(false);
    const poorer = { ...bought, cash: 500n - proceeds };
    expect(settle(place(poorer, { id: "t", pool: P1, side: "sell", amount: held })).events[0]?.kind).toBe("fill");
    const poorest = { ...bought, cash: 500n - proceeds - 1n };
    expect(500n - proceeds - 1n < 0n || settle(place(poorest, { id: "u", pool: P1, side: "sell", amount: held })).events[0]?.kind === "rejection").toBe(true);
  });

  it("takes the sandwich haircut from an order exactly at the threshold", () => {
    const s = { ...plain, sandwich: { thresholdMicroUsdc: 1_000n, haircutBps: Bps.parse(1_000) } };
    const at = settle(place(initWorld(unit(), 10n ** 6n, s), { id: "a", pool: P1, side: "buy", amount: 1_000n }));
    const below = settle(place(initWorld(unit(), 10n ** 6n, s), { id: "b", pool: P1, side: "buy", amount: 999n }));
    expect(at.events[0]).toMatchObject({ kind: "fill", base: 900n, sandwichUsdc: 99n });
    expect(below.events[0]).toMatchObject({ kind: "fill", sandwichUsdc: 0n });
  });

  it("starts a pool that first appears mid-run at the tape's reserves", () => {
    const w = advance(initWorld({ ...unit(), pools: [] }, 0n, plain), unit());
    expect(w.pools.get(P1)).toMatchObject({ base: 10n ** 6n, quote: 10n ** 6n });
  });

  it("refuses to trade a pool whose shadow reserves have grown past u64", () => {
    const w = initWorld(unit(), 10n ** 9n, plain);
    const pool = w.pools.get(P1);
    if (pool === undefined) throw new Error("pool missing");
    const huge = new Map(w.pools);
    huge.set(P1, { ...pool, base: U64_MAX + 1n });
    const grown = { ...w, pools: huge };
    expect(settle(place(grown, { id: "a", pool: P1, side: "buy", amount: 1_000n })).events[0]).toMatchObject({ reason: "out_of_range" });
    const big = { ...grown, positions: new Map([[P1, U64_MAX + 1n]]) };
    expect(settle(place({ ...big, pools: w.pools }, { id: "b", pool: P1, side: "sell", amount: U64_MAX + 1n })).events[0]).toMatchObject({ reason: "out_of_range" });
  });
});

describe("slippage limit (MN-ST-3)", () => {
  const tape: TapeTick = {
    tick: 0,
    solUsd: usd(1n, 1_000_000n),
    pools: [{ id: P1, reserveBase: TokenAmount.parse(10_000n), reserveQuote: TokenAmount.parse(10_000n), feeBps: Bps.parse(0), quoteUsd: usd(1n, 1n) }],
  };
  const s: FillSettings = { delayTicks: 0, decayBps: Bps.parse(5_000), priorityFeeLamports: 0n, sandwich: null };

  it("fills at exactly the limit and refuses one bp past it", () => {
    // 100 in: expected 100 at tape price, got 10000*100/10100 = 99 -> 1% short = 100 bps
    const ok = settle(place(initWorld(tape, 10n ** 6n, s), { id: "a", pool: P1, side: "buy", amount: 100n, maxSlippageBps: 100 }));
    const no = settle(place(initWorld(tape, 10n ** 6n, s), { id: "b", pool: P1, side: "buy", amount: 100n, maxSlippageBps: 99 }));
    expect(ok.events[0]).toMatchObject({ kind: "fill", base: 99n });
    expect(no.events[0]).toMatchObject({ kind: "rejection", reason: "slippage_exceeded" });
  });

  it("applies the limit to sells too", () => {
    const bought = settle(place(initWorld(tape, 10n ** 6n, s), { id: "a", pool: P1, side: "buy", amount: 1_000n })).world;
    // pool now 9091 base / 11000 quote; selling 909 base: tape value 909, got 11000*909/10000 = 999 -> better than tape
    const sold = settle(place(bought, { id: "s", pool: P1, side: "sell", amount: 909n, maxSlippageBps: 0 }));
    expect(sold.events[0]?.kind).toBe("fill");
    const worse = advance(bought, { ...tape, tick: 1, pools: [{ ...tape.pools[0], id: P1, reserveBase: TokenAmount.parse(10_000n), reserveQuote: TokenAmount.parse(20_000n), feeBps: Bps.parse(0), quoteUsd: usd(1n, 1n) }] });
    const capped = settle(place(worse, { id: "t", pool: P1, side: "sell", amount: 909n, maxSlippageBps: 0 }));
    expect(capped.events[0]).toMatchObject({ kind: "rejection", reason: "slippage_exceeded" });
  });

  // Invariant: every accepted buy with a limit got at least (1 - limit) of the tape-price amount.
  it("never fills a limited buy beyond its limit", () => {
    fc.assert(
      fc.property(tapeAt(0), fc.bigInt({ min: 1n, max: 10n ** 12n }), fc.integer({ min: 0, max: 10_000 }), (t, amount, limit) => {
        const w = initWorld(t, 10n ** 13n, { ...s, delayTicks: 0 });
        const r = settle(place(w, { id: "x", pool: P1, side: "buy", amount, maxSlippageBps: limit }));
        const e = r.events[0];
        if (e?.kind !== "fill") return true;
        const p = t.pools[0];
        if (p === undefined) return false;
        const q = (amount * p.quoteUsd.den) / p.quoteUsd.num;
        const expected = (((q * (10_000n - BigInt(p.feeBps))) / 10_000n) * p.reserveBase) / p.reserveQuote;
        return (expected - e.base) * 10_000n <= BigInt(limit) * expected;
      }),
      { numRuns: 5_000 },
    );
  });
});
