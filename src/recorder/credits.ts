import type { PoolId } from "../model/units.js";

// Credit budget (SPEC.md "Tape recorder"; MN-TR-4) and subscription limits (MN-TR-7).
// Credits are counted in tenths so nothing here is a float: a WebSocket message costs 1 tenth
// (0.1 credit), a REST call 10 tenths (1 credit).

export const WS_MESSAGE_TENTHS = 1n;
export const REST_CALL_TENTHS = 10n;
/** Rates are measured over the last hour and projected over a 30-day month. */
export const WINDOW_MS = 3_600_000;
const MONTH_MS = 30n * 86_400_000n;
const BUCKET_MS = 60_000;

/** At most this many pool subscriptions per channel on one socket. */
export const MAX_SUBSCRIPTIONS_PER_CHANNEL = 100;
export const CHANNELS = ["OnchainTrade", "OnchainOHLCV", "OnchainPoolStats"] as const;

interface Bucket {
  pools: Map<PoolId, bigint>;
  rest: bigint;
}

export class CreditMeter {
  /** One bucket per minute. */
  private readonly buckets = new Map<number, Bucket>();

  private bucket(at: number): Bucket {
    const key = Math.floor(at / BUCKET_MS);
    const found = this.buckets.get(key);
    if (found !== undefined) return found;
    const fresh: Bucket = { pools: new Map(), rest: 0n };
    this.buckets.set(key, fresh);
    return fresh;
  }

  message(pool: PoolId, at: number): void {
    const b = this.bucket(at);
    b.pools.set(pool, (b.pools.get(pool) ?? 0n) + WS_MESSAGE_TENTHS);
  }

  restCall(at: number): void {
    this.bucket(at).rest += REST_CALL_TENTHS;
  }

  /** A REST call made for one pool (a trades poll): charged to that pool, so the budget can drop it. */
  poolCall(pool: PoolId, at: number): void {
    const b = this.bucket(at);
    b.pools.set(pool, (b.pools.get(pool) ?? 0n) + REST_CALL_TENTHS);
  }

  /** Tenths spent per pool, and on REST, over the hour ending at `now`. Older buckets are discarded. */
  window(now: number): { perPool: Map<PoolId, bigint>; rest: bigint } {
    const oldest = Math.floor((now - WINDOW_MS) / BUCKET_MS);
    const perPool = new Map<PoolId, bigint>();
    let rest = 0n;
    for (const [key, b] of this.buckets) {
      if (key <= oldest) {
        this.buckets.delete(key);
        continue;
      }
      rest += b.rest;
      for (const [pool, tenths] of b.pools) perPool.set(pool, (perPool.get(pool) ?? 0n) + tenths);
    }
    return { perPool, rest };
  }
}

/** Tenths spent in one window, projected over a month (rounded up). */
export const projectMonthly = (windowTenths: bigint): bigint => (windowTenths * MONTH_MS + BigInt(WINDOW_MS) - 1n) / BigInt(WINDOW_MS);

export interface DropPlan {
  /** Pools to unsubscribe, quietest first. */
  drop: PoolId[];
  /** Projected monthly tenths after the drops. */
  projected: bigint;
}

/**
 * MN-TR-4: when the projection is over the budget, drop the quietest pools first until it is
 * not. Every pool is dropped if even REST alone is over the budget.
 */
export function planDrops(perPool: ReadonlyMap<PoolId, bigint>, restTenths: bigint, monthlyBudgetTenths: bigint): DropPlan {
  const pools = [...perPool.entries()].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] < b[0] ? -1 : 1));
  let spent = restTenths + pools.reduce((sum, [, t]) => sum + t, 0n);
  const drop: PoolId[] = [];
  for (const [p, t] of pools) {
    if (projectMonthly(spent) <= monthlyBudgetTenths) break;
    drop.push(p);
    spent -= t;
  }
  return { drop, projected: projectMonthly(spent) };
}

export interface SocketPlan {
  /** The pools this socket subscribes to on every channel. */
  pools: PoolId[];
}

/** MN-TR-7: split pools across sockets so no socket has more than 100 per channel. */
export function planSockets(pools: readonly PoolId[]): SocketPlan[] {
  const unique = [...new Set(pools)];
  const out: SocketPlan[] = [];
  for (let i = 0; i < unique.length; i += MAX_SUBSCRIPTIONS_PER_CHANNEL) out.push({ pools: unique.slice(i, i + MAX_SUBSCRIPTIONS_PER_CHANNEL) });
  return out;
}
