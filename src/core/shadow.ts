import {
  BASE_FEE_LAMPORTS,
  BPS_DENOMINATOR,
  type Bps,
  type PoolId,
  type Ratio,
  TokenAmount,
} from "../model/units.js";
import { swap, type SwapError } from "./amm.js";

// Shadow pools and fills, SPEC.md "Shadow pools and fills". Pure: every function returns a
// new World and never changes its arguments, so one run cannot touch another run's pools or
// the tape (MN-SP-6).

/** One pool as the tape records it at one tick. */
export interface TapePool {
  readonly id: PoolId;
  readonly reserveBase: TokenAmount;
  readonly reserveQuote: TokenAmount;
  readonly feeBps: Bps;
  /** Micro-USDC per quote base unit (1/1 for a USDC-quoted pool). */
  readonly quoteUsd: Ratio;
}

export interface TapeTick {
  readonly tick: number;
  readonly pools: readonly TapePool[];
  /** Micro-USDC per lamport, for network fees. */
  readonly solUsd: Ratio;
}

export interface FillSettings {
  /** Ticks between placing and filling an order, 0..3. */
  readonly delayTicks: number;
  /** Share of the run's own impact kept each tick, in bps (5_000 = half). */
  readonly decayBps: Bps;
  readonly priorityFeeLamports: bigint;
  readonly sandwich: { readonly thresholdMicroUsdc: bigint; readonly haircutBps: Bps } | null;
}

export interface ShadowPool {
  readonly tape: TapePool;
  readonly base: bigint;
  readonly quote: bigint;
}

export type Side = "buy" | "sell";

export interface Order {
  readonly id: string;
  readonly pool: PoolId;
  readonly side: Side;
  /** Buy: micro-USDC to spend. Sell: base units to sell. */
  readonly amount: bigint;
  readonly placedTick: number;
  /** Refuse the fill if it would cost more than this beyond the tape price (MN-ST-3). */
  readonly maxSlippageBps?: number;
}

export type RejectReason = SwapError | "unknown_pool" | "insufficient_cash" | "insufficient_position" | "slippage_exceeded";

export interface Fill {
  readonly kind: "fill";
  readonly orderId: string;
  readonly pool: PoolId;
  readonly side: Side;
  readonly tick: number;
  /** Buy: micro-USDC requested. Sell: base units requested. */
  readonly requested: bigint;
  /** Base units bought or sold. */
  readonly base: bigint;
  /** Micro-USDC paid (buy) or received (sell), before the network fee. */
  readonly usdc: bigint;
  readonly poolFeeUsdc: bigint;
  readonly networkFeeUsdc: bigint;
  readonly sandwichUsdc: bigint;
  /** Signed: what the fill cost beyond the tape price, pool fee excluded. */
  readonly slippageUsdc: bigint;
}

export interface Rejection {
  readonly kind: "rejection";
  readonly orderId: string;
  readonly pool: PoolId;
  readonly side: Side;
  readonly tick: number;
  readonly reason: RejectReason;
}

export type FillEvent = Fill | Rejection;

export interface World {
  readonly tick: number;
  readonly cash: bigint;
  readonly positions: ReadonlyMap<PoolId, bigint>;
  readonly pools: ReadonlyMap<PoolId, ShadowPool>;
  readonly pending: readonly Order[];
  readonly solUsd: Ratio;
  readonly settings: FillSettings;
}

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
const atLeastOne = (v: bigint): bigint => (v < 1n ? 1n : v);

export function initWorld(tape: TapeTick, startCash: bigint, settings: FillSettings): World {
  const pools = new Map<PoolId, ShadowPool>();
  for (const p of tape.pools) pools.set(p.id, { tape: p, base: p.reserveBase, quote: p.reserveQuote });
  return { tick: tape.tick, cash: startCash, positions: new Map(), pools, pending: [], solUsd: tape.solUsd, settings };
}

/** Move every shadow pool to the new tape tick, keeping decayBps of the run's own impact. */
export function advance(world: World, tape: TapeTick): World {
  const keep = BigInt(world.settings.decayBps);
  const pools = new Map<PoolId, ShadowPool>();
  for (const next of tape.pools) {
    const old = world.pools.get(next.id);
    const impactBase = old === undefined ? 0n : ((old.base - old.tape.reserveBase) * keep) / BPS_DENOMINATOR;
    const impactQuote = old === undefined ? 0n : ((old.quote - old.tape.reserveQuote) * keep) / BPS_DENOMINATOR;
    pools.set(next.id, {
      tape: next,
      base: atLeastOne(next.reserveBase + impactBase),
      quote: atLeastOne(next.reserveQuote + impactQuote),
    });
  }
  return { ...world, tick: tape.tick, pools, solUsd: tape.solUsd };
}

/** (expected - got) / expected > limit, exactly. */
function beyond(expected: bigint, got: bigint, limitBps: number | undefined): boolean {
  if (limitBps === undefined || expected <= 0n) return false;
  return (expected - got) * BPS_DENOMINATOR > BigInt(limitBps) * expected;
}

export function place(world: World, order: Omit<Order, "placedTick">): World {
  return { ...world, pending: [...world.pending, { ...order, placedTick: world.tick }] };
}

/** Fill, in placing order, every pending order whose delay has passed. */
export function settle(world: World): { world: World; events: FillEvent[] } {
  let current: World = world;
  const waiting: Order[] = [];
  const events: FillEvent[] = [];
  for (const order of world.pending) {
    if (order.placedTick + world.settings.delayTicks > world.tick) {
      waiting.push(order);
      continue;
    }
    const result = execute(current, order);
    current = result.world;
    events.push(result.event);
  }
  return { world: { ...current, pending: waiting }, events };
}

export function networkFeeUsdc(world: World): bigint {
  const lamports = BASE_FEE_LAMPORTS + world.settings.priorityFeeLamports;
  return ceilDiv(lamports * world.solUsd.num, world.solUsd.den);
}

function reject(world: World, order: Order, reason: RejectReason): { world: World; event: FillEvent } {
  return { world, event: { kind: "rejection", orderId: order.id, pool: order.pool, side: order.side, tick: world.tick, reason } };
}

function token(v: bigint): TokenAmount | null {
  const parsed = TokenAmount.safeParse(v);
  return parsed.success ? parsed.data : null;
}

/** Execute one order against the current world. A rejection returns the world unchanged. */
export function execute(world: World, order: Order): { world: World; event: FillEvent } {
  const pool = world.pools.get(order.pool);
  if (pool === undefined) return reject(world, order, "unknown_pool");
  if (order.amount <= 0n) return reject(world, order, "non_positive_input");
  const fee = networkFeeUsdc(world);
  const { num, den } = pool.tape.quoteUsd;
  const feeBps = BigInt(pool.tape.feeBps);
  const tapeBase = pool.tape.reserveBase;
  const tapeQuote = pool.tape.reserveQuote;
  const reserveBase = token(pool.base);
  const reserveQuote = token(pool.quote);
  if (reserveBase === null || reserveQuote === null) return reject(world, order, "out_of_range");

  if (order.side === "buy") {
    if (world.cash < order.amount + fee) return reject(world, order, "insufficient_cash");
    const quoteIn = token((order.amount * den) / num);
    if (quoteIn === null) return reject(world, order, "out_of_range");
    const result = swap({ reserveIn: reserveQuote, reserveOut: reserveBase, feeBps: pool.tape.feeBps }, quoteIn);
    if (!result.ok) return reject(world, order, result.error);
    const expectedBase = (((quoteIn * (BPS_DENOMINATOR - feeBps)) / BPS_DENOMINATOR) * tapeBase) / tapeQuote;
    if (beyond(expectedBase, result.amountOut, order.maxSlippageBps)) return reject(world, order, "slippage_exceeded");
    const sandwich = world.settings.sandwich;
    const haircut =
      sandwich !== null && order.amount >= sandwich.thresholdMicroUsdc
        ? (result.amountOut * BigInt(sandwich.haircutBps)) / BPS_DENOMINATOR
        : 0n;
    const got = result.amountOut - haircut;
    const held = world.positions.get(order.pool) ?? 0n;
    const positions = new Map(world.positions);
    positions.set(order.pool, held + got);
    const pools = new Map(world.pools);
    pools.set(order.pool, { tape: pool.tape, base: result.reserveOut, quote: result.reserveIn });
    const quoteNet = (quoteIn * (BPS_DENOMINATOR - feeBps)) / BPS_DENOMINATOR;
    const valueAtTape = (result.amountOut * tapeQuote) / tapeBase;
    const toUsdc = (q: bigint): bigint => (q * num) / den;
    const fill: Fill = {
      kind: "fill",
      orderId: order.id,
      pool: order.pool,
      side: "buy",
      tick: world.tick,
      requested: order.amount,
      base: got,
      usdc: order.amount,
      poolFeeUsdc: (order.amount * feeBps) / BPS_DENOMINATOR,
      networkFeeUsdc: fee,
      sandwichUsdc: toUsdc((haircut * tapeQuote) / tapeBase),
      slippageUsdc: toUsdc(quoteNet - valueAtTape),
    };
    return { world: { ...world, cash: world.cash - order.amount - fee, positions, pools }, event: fill };
  }

  const held = world.positions.get(order.pool) ?? 0n;
  if (order.amount > held) return reject(world, order, "insufficient_position");
  const baseIn = token(order.amount);
  if (baseIn === null) return reject(world, order, "out_of_range");
  const result = swap({ reserveIn: reserveBase, reserveOut: reserveQuote, feeBps: pool.tape.feeBps }, baseIn);
  if (!result.ok) return reject(world, order, result.error);
  const expectedQuote = (((order.amount * tapeQuote) / tapeBase) * (BPS_DENOMINATOR - feeBps)) / BPS_DENOMINATOR;
  if (beyond(expectedQuote, result.amountOut, order.maxSlippageBps)) return reject(world, order, "slippage_exceeded");
  const proceeds = (result.amountOut * num) / den;
  if (world.cash + proceeds < fee) return reject(world, order, "insufficient_cash");
  const positions = new Map(world.positions);
  positions.set(order.pool, held - order.amount);
  const pools = new Map(world.pools);
  pools.set(order.pool, { tape: pool.tape, base: result.reserveIn, quote: result.reserveOut });
  const valueAtTape = (order.amount * tapeQuote) / tapeBase;
  const valueNet = (valueAtTape * (BPS_DENOMINATOR - feeBps)) / BPS_DENOMINATOR;
  const fill: Fill = {
    kind: "fill",
    orderId: order.id,
    pool: order.pool,
    side: "sell",
    tick: world.tick,
    requested: order.amount,
    base: order.amount,
    usdc: proceeds,
    poolFeeUsdc: (((order.amount * feeBps) / BPS_DENOMINATOR) * tapeQuote * num) / (tapeBase * den),
    networkFeeUsdc: fee,
    sandwichUsdc: 0n,
    slippageUsdc: ((valueNet - result.amountOut) * num) / den,
  };
  return { world: { ...world, cash: world.cash + proceeds - fee, positions, pools }, event: fill };
}

/** Value of a position at the shadow pool's price, in micro-USDC, rounded down. */
export function positionValue(world: World, pool: PoolId): bigint {
  const p = world.pools.get(pool);
  const held = world.positions.get(pool) ?? 0n;
  if (p === undefined || held === 0n) return 0n;
  return (held * p.quote * p.tape.quoteUsd.num) / (p.base * p.tape.quoteUsd.den);
}

export function equity(world: World): bigint {
  let total = world.cash;
  for (const id of world.positions.keys()) total += positionValue(world, id);
  return total;
}
