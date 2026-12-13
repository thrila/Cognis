import { z } from 'zod';

// The public pages' API replies, parsed before the UI sees them. The workspace has its own
// client and schemas in src/api/.

export const ApiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  fix: z.string().optional(),
  path: z.string().optional(),
});

export const EnvelopeSchema = z.union([
  z.object({ ok: z.literal(true), data: z.unknown(), quota: z.unknown().optional() }),
  z.object({ ok: z.literal(false), error: ApiErrorSchema, quota: z.unknown().optional() }),
]);

export const PoolSchema = z.object({
  pool: z.string(),
  tape: z.string(),
  tick: z.number().int().nonnegative(),
  price_usd: z.string(),
  liquidity_usd: z.string(),
  volume_1h_usd: z.string(),
  volume_24h_usd: z.string(),
  buys: z.number().int().nonnegative(),
  sells: z.number().int().nonnegative(),
  fee_bps: z.number().int().nonnegative(),
  stale_ticks: z.number().int().nonnegative(),
  /** Null when the tape stored no name for the pool (MN-TR-8). */
  base_symbol: z.string().nullable(),
  quote_symbol: z.string().nullable(),
  dex: z.string().nullable(),
});
export const PoolsSchema = z.array(PoolSchema);

export const TapeSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(['recording', 'done']),
  pools: z.array(z.string()),
  tick_seconds: z.number().int().positive(),
  started_at: z.number().int(),
  ended_at: z.number().int().nullable(),
  last_tick: z.number().int().nullable(),
});
export const TapesSchema = z.array(TapeSchema);

export type Pool = z.infer<typeof PoolSchema>;
export type Tape = z.infer<typeof TapeSchema>;
