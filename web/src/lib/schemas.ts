import { z } from 'zod';

// Every shape that crosses the network is parsed here before the UI sees it.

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

export const ApiKeySchema = z.string().regex(/^cg_[0-9a-f]{48}$/);
// POST /auth/siws/verify returns the auth service's IssuedKey fields as-is.
export const SiwsKeySchema = z.object({
  userId: z.string(),
  keyId: z.string(),
  key: ApiKeySchema,
});
// POST /keys wraps a key for display with a note (used by the workspace later).
export const CreatedKeySchema = z.object({
  key_id: z.string(),
  key: ApiKeySchema,
  note: z.string(),
});

export const ChallengeSchema = z.object({
  nonce: z.string(),
  message: z.string(),
  expires_at: z.number(),
});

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

export type SiwsKey = z.infer<typeof SiwsKeySchema>;
export type CreatedKey = z.infer<typeof CreatedKeySchema>;
export type Challenge = z.infer<typeof ChallengeSchema>;
export type Pool = z.infer<typeof PoolSchema>;
export type Tape = z.infer<typeof TapeSchema>;
