import type { Pool, Tape } from '@/lib/schemas';

// Fixed, checked-in illustrative data. MN-WEB-3: every place this is drawn says "Simulated".
// The shapes match the API so the same table and chart can render live data later.

export const RUG_START_TICK = 72;
export const DEMO_TICKS = 120;

export interface EquityPoint {
  readonly tick: number;
  readonly calm: number;
  readonly rug: number;
}

export const DEMO_EQUITY: readonly EquityPoint[] = Array.from({ length: DEMO_TICKS }, (_, tick) => {
  const calmNoise = Math.sin(tick / 4.7) * 0.003 + Math.sin(tick / 11.3) * 0.002;
  const calm = 10_000 * (1 + 0.00075 * tick + calmNoise);
  let rug = calm;
  if (tick > RUG_START_TICK) {
    const progress = (tick - RUG_START_TICK) / (DEMO_TICKS - 1 - RUG_START_TICK);
    rug = calm * (1 - 0.615 * progress ** 0.72) - Math.sin(tick / 2.1) * 12;
  }
  return { tick, calm: Math.max(0, calm), rug: Math.max(0, rug) };
});

// Stress score: 100 is unshaken (the same scale as a real report).
export const DEMO_SCORES = { calm: 91, rug: 22 } as const;

export const DEMO_POOLS: readonly Pool[] = [
  {
    pool: 'SOL / USDC',
    tape: 'tape_demo_rug',
    tick: 119,
    price_usd: '184.32',
    liquidity_usd: '1284000.00',
    volume_1h_usd: '48200.00',
    volume_24h_usd: '842000.00',
    buys: 1284,
    sells: 1192,
    fee_bps: 25,
    stale_ticks: 0,
  },
  {
    pool: 'JUP / USDC',
    tape: 'tape_demo_rug',
    tick: 119,
    price_usd: '0.8421',
    liquidity_usd: '684200.00',
    volume_1h_usd: '19400.00',
    volume_24h_usd: '312400.00',
    buys: 842,
    sells: 917,
    fee_bps: 30,
    stale_ticks: 3,
  },
  {
    pool: 'PYTH / USDC',
    tape: 'tape_demo_rug',
    tick: 119,
    price_usd: '0.3624',
    liquidity_usd: '248900.00',
    volume_1h_usd: '6100.00',
    volume_24h_usd: '96800.00',
    buys: 318,
    sells: 284,
    fee_bps: 25,
    stale_ticks: 0,
  },
  {
    pool: 'MNDE / SOL',
    tape: 'tape_demo_calm',
    tick: 119,
    price_usd: '0.001842',
    liquidity_usd: '92400.00',
    volume_1h_usd: '2400.00',
    volume_24h_usd: '41200.00',
    buys: 126,
    sells: 141,
    fee_bps: 30,
    stale_ticks: 11,
  },
];

export const DEMO_POOL_META: Readonly<Record<string, { readonly pair: string; readonly dex: string; readonly approximate: boolean }>> = {
  'SOL / USDC': { pair: 'SOL / USDC', dex: 'Raydium', approximate: false },
  'JUP / USDC': { pair: 'JUP / USDC', dex: 'Orca', approximate: true },
  'PYTH / USDC': { pair: 'PYTH / USDC', dex: 'Raydium', approximate: false },
  'MNDE / SOL': { pair: 'MNDE / SOL', dex: 'Orca', approximate: true },
};

const at = (hour: number): number => Date.UTC(2026, 11, 10, hour, 0, 0);

export const DEMO_TAPES: readonly Tape[] = [
  {
    id: 'tape_demo_rug',
    name: 'Rug storm · 12 Dec',
    status: 'done',
    pools: ['SOL / USDC', 'JUP / USDC', 'PYTH / USDC'],
    tick_seconds: 1,
    started_at: at(18),
    ended_at: at(18) + 120_000,
    last_tick: 119,
  },
  {
    id: 'tape_demo_calm',
    name: 'Calm open · 12 Dec',
    status: 'done',
    pools: ['SOL / USDC', 'MNDE / SOL'],
    tick_seconds: 1,
    started_at: at(14),
    ended_at: at(14) + 120_000,
    last_tick: 119,
  },
  {
    id: 'tape_demo_live',
    name: 'Long tail · recording',
    status: 'recording',
    pools: ['JUP / USDC', 'PYTH / USDC'],
    tick_seconds: 1,
    started_at: at(22),
    ended_at: null,
    last_tick: 84,
  },
];
