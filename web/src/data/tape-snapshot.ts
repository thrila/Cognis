import type { Pool, Tape } from '@/lib/schemas';

// A fixed copy of the live catalog, taken from /api/v1/tapes and /api/v1/pools on
// 13 December 2026, so the /tapes page shows real rows without an account. Signed-in visitors
// load the current catalog instead. The pool names were read from CoinGecko's pool endpoint on
// the same day; the tape itself was recorded before names were stored.

export const SNAPSHOT_DATE = '13 Dec 2026';

export const SNAPSHOT_TAPES: readonly Tape[] = [
  {
    id: 'tape_5rfg9hry88',
    name: 'Live SOL pools (Demo polling, 2026-12-12)',
    status: 'done',
    pools: ['A8VhhAW1csun1CSdoeRYH8giZu8ZU8h4Swdj9cbjVGuP', 'BRYMedvYCpZtps3xdzrU3dWsi37eTZeqw6bZkAWvGNWU', '4P1nKjnW8enijMRD7r9ueJT4ZuKrfRddC7K5boqTdyUy'],
    tick_seconds: 1,
    started_at: 1797071079382,
    ended_at: 1797120617479,
    last_tick: 8928,
  },
  {
    id: 'tape_smkt2abcde',
    name: 'Synthetic smoke tape (10 min)',
    status: 'done',
    pools: ['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
    tick_seconds: 1,
    started_at: 0,
    ended_at: 600000,
    last_tick: 599,
  },
];

export const SNAPSHOT_POOLS: readonly Pool[] = [
  { pool: 'A8VhhAW1csun1CSdoeRYH8giZu8ZU8h4Swdj9cbjVGuP', tape: 'tape_5rfg9hry88', tick: 8928, price_usd: '5.69659408', liquidity_usd: '4833429.75', volume_1h_usd: '131684.39', volume_24h_usd: '3206461.23', buys: 0, sells: 0, fee_bps: 30, stale_ticks: 0, base_symbol: 'UOF', quote_symbol: 'SOL', dex: 'pumpswap' },
  { pool: 'BRYMedvYCpZtps3xdzrU3dWsi37eTZeqw6bZkAWvGNWU', tape: 'tape_5rfg9hry88', tick: 8928, price_usd: '0.12212391', liquidity_usd: '705814.97', volume_1h_usd: '3839.56', volume_24h_usd: '168890.83', buys: 0, sells: 0, fee_bps: 30, stale_ticks: 0, base_symbol: 'NBR', quote_symbol: 'SOL', dex: 'pumpswap' },
  { pool: '4P1nKjnW8enijMRD7r9ueJT4ZuKrfRddC7K5boqTdyUy', tape: 'tape_5rfg9hry88', tick: 8928, price_usd: '0.00429233', liquidity_usd: '154739.14', volume_1h_usd: '1884258.12', volume_24h_usd: '39921067.33', buys: 0, sells: 0, fee_bps: 30, stale_ticks: 0, base_symbol: 'PREDICT', quote_symbol: 'SOL', dex: 'pumpswap' },
];
