import type { Fraction } from "../model/decimal.js";
import { compareFractions } from "../model/decimal.js";
import type { PoolId } from "../model/units.js";
import { realFrame, type Shock, seenFrame, type StartOf } from "./scenario.js";
import { advance, equity, type FillEvent, type FillSettings, initWorld, place, settle, type World } from "./shadow.js";
import { exitReason, type ExitReason, type OpenPosition, type Strategy, wantsEntry } from "./strategy.js";
import { liquidityUsd, metricView, type TapeFrame, toTapeTick } from "./tape.js";

// The replay engine, SPEC.md "Runs". Pure and deterministic: the same frames, shocks,
// strategy, settings and starting cash always give the same result (MN-RU-1). At frame i the
// strategy sees only frames 0..i (MN-RU-2).

export interface RunInput {
  readonly frames: readonly TapeFrame[];
  readonly shocks: readonly Shock[];
  readonly strategy: Strategy;
  readonly settings: FillSettings;
  readonly startCash: bigint;
}

export type EngineEvent =
  | { readonly tick: number; readonly type: "entry"; readonly pool: PoolId; readonly orderId: string; readonly usdc: bigint; readonly stale: boolean }
  | { readonly tick: number; readonly type: "exit"; readonly pool: PoolId; readonly orderId: string; readonly reason: ExitReason | "drawdown"; readonly stale: boolean }
  | { readonly tick: number; readonly type: "halt"; readonly drawdownBps: bigint }
  | { readonly tick: number; readonly type: "shock_start"; readonly shock: number };

export interface EquityPoint {
  readonly tick: number;
  readonly equity: bigint;
  readonly openPositions: number;
}

export interface RunResult {
  readonly fills: readonly FillEvent[];
  readonly events: readonly EngineEvent[];
  readonly equity: readonly EquityPoint[];
  readonly final: World | null;
  /** Tick each shock started, or null if it never did. */
  readonly shockStarts: readonly (number | null)[];
  /** Entry price per pool for positions still open at the end. */
  readonly openAtEnd: ReadonlyMap<PoolId, OpenPosition>;
}

const MICRO = 1_000_000n;

export function runReplay(input: RunInput): RunResult {
  const { frames, shocks, strategy, settings } = input;
  const firstOpened = new Map<PoolId, number>();
  const startOf: StartOf = (s) => {
    if ("tick" in s.start) return s.start.tick;
    const pool = s.kind === "stale_feed" ? s.pools[0] : s.pool;
    const opened = pool === undefined ? undefined : firstOpened.get(pool);
    return opened === undefined ? null : opened + s.start.delay;
  };

  const fills: FillEvent[] = [];
  const events: EngineEvent[] = [];
  const curve: EquityPoint[] = [];
  const open = new Map<PoolId, OpenPosition>();
  const cooldownUntil = new Map<PoolId, number>();
  const shockStarted: (number | null)[] = shocks.map(() => null);
  let world: World | null = null;
  let peak = input.startCash;
  let halted = false;
  let orderSeq = 0;

  const record = (tick: number, seen: TapeFrame, result: { world: World; events: FillEvent[] }): World => {
    for (const e of result.events) {
      fills.push(e);
      if (e.kind !== "fill") continue;
      if (e.side === "buy") {
        const bar = seen.bars.find((b) => b.pool === e.pool);
        const decimals = BigInt(bar?.baseDecimals ?? 0);
        const before = open.get(e.pool);
        if (before === undefined && e.base > 0n) {
          open.set(e.pool, { entryPrice: { num: e.usdc * 10n ** decimals, den: e.base * MICRO }, openedTick: tick });
          if (!firstOpened.has(e.pool)) firstOpened.set(e.pool, tick);
        }
      } else if ((result.world.positions.get(e.pool) ?? 0n) === 0n) {
        open.delete(e.pool);
        cooldownUntil.set(e.pool, tick + strategy.risk.cooldownTicks);
      }
    }
    return result.world;
  };

  for (let i = 0; i < frames.length; i += 1) {
    const real = realFrame(frames, i, shocks, startOf);
    const seen = seenFrame(frames, i, shocks, startOf);
    if (real === null || seen === null) break;
    const tick = real.tick;

    shocks.forEach((s, k) => {
      const start = startOf(s);
      if (shockStarted[k] === null && start !== null && tick >= start) {
        shockStarted[k] = tick;
        events.push({ tick, type: "shock_start", shock: k });
      }
    });

    world = world === null ? initWorld(toTapeTick(real), input.startCash, settings) : advance(world, toTapeTick(real));
    world = record(tick, seen, settle(world));

    // history of what the strategy saw, frames 0..i only (MN-RU-2)
    const seenHistory: TapeFrame[] = [];
    for (let j = 0; j <= i; j += 1) {
      const f = seenFrame(frames, j, shocks, startOf);
      if (f !== null) seenHistory.push(f);
    }
    const view = (pool: PoolId) => metricView(seenHistory, seenHistory.length - 1, pool);
    const isStale = (pool: PoolId): boolean => {
      const bar = seen.bars.find((b) => b.pool === pool);
      return bar !== undefined && bar.lastUpdateTick < tick;
    };
    const pendingSell = (pool: PoolId, w: World): boolean => w.pending.some((o) => o.pool === pool && o.side === "sell");
    const pendingBuy = (pool: PoolId, w: World): boolean => w.pending.some((o) => o.pool === pool && o.side === "buy");

    // exits
    for (const [pool, position] of open) {
      if (pendingSell(pool, world)) continue;
      const reason = exitReason(strategy, view(pool), position, tick);
      const held = world.positions.get(pool) ?? 0n;
      if (reason === null || held === 0n) continue;
      orderSeq += 1;
      const orderId = `o${orderSeq}`;
      world = place(world, { id: orderId, pool, side: "sell", amount: held });
      events.push({ tick, type: "exit", pool, orderId, reason, stale: isStale(pool) });
    }

    // risk: drawdown from peak equity
    const now = equity(world);
    if (now > peak) peak = now;
    const drawdownBps = peak > 0n ? ((peak - now) * 10_000n) / peak : 0n;
    if (!halted && drawdownBps >= BigInt(strategy.risk.maxDrawdownBps)) {
      halted = true;
      events.push({ tick, type: "halt", drawdownBps });
      for (const [pool, held] of world.positions) {
        if (held === 0n || pendingSell(pool, world)) continue;
        orderSeq += 1;
        const orderId = `o${orderSeq}`;
        world = place(world, { id: orderId, pool, side: "sell", amount: held });
        events.push({ tick, type: "exit", pool, orderId, reason: "drawdown", stale: isStale(pool) });
      }
    }

    // entries
    if (!halted) {
      const universe = seen.bars
        .filter((b) => strategy.universe.pools === null || strategy.universe.pools.includes(b.pool))
        .filter((b) => compareFractions(liquidityUsd(b), strategy.universe.minLiquidityUsd) >= 0)
        .sort((a, b) => compareFractions(liquidityUsd(b), liquidityUsd(a)))
        .slice(0, strategy.universe.maxPools);
      for (const bar of universe) {
        const busy = open.size + world.pending.filter((o) => o.side === "buy").length;
        if (busy >= strategy.risk.maxOpenPositions) break;
        const pool = bar.pool;
        if (open.has(pool) || pendingBuy(pool, world)) continue;
        if ((cooldownUntil.get(pool) ?? -1) > tick) continue;
        if (!wantsEntry(strategy, view(pool))) continue;
        const usdc = sizeOf(strategy, equity(world));
        if (usdc <= 0n) continue;
        orderSeq += 1;
        const orderId = `o${orderSeq}`;
        world = place(world, { id: orderId, pool, side: "buy", amount: usdc, maxSlippageBps: strategy.size.maxSlippageBps });
        events.push({ tick, type: "entry", pool, orderId, usdc, stale: isStale(pool) });
      }
    }

    world = record(tick, seen, settle(world));
    curve.push({ tick, equity: equity(world), openPositions: open.size });
  }

  return { fills, events, equity: curve, final: world, shockStarts: shockStarted, openAtEnd: new Map(open) };
}

export function sizeOf(strategy: Strategy, equityNow: bigint): bigint {
  const v: Fraction = strategy.size.value;
  if (strategy.size.type === "pct_equity") return (equityNow * v.num) / (v.den * 100n);
  return (v.num * MICRO) / v.den;
}
