// Shared plumbing for the two pool-feed clients (Meteora DLMM, Raydium v3). Read only: nothing
// in either client can sign or place a trade (SPEC.md "Pool signals (Meteora and Raydium)").

export const POOL_FEED_TIMEOUT_MS = 15_000;

export type PoolFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; redirect: "manual"; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

/** The feed did not answer, answered something else, or answered in a shape it never has before. */
export class PoolFeedError extends Error {}

/** A short, safe reason for a caller: never a URL (a feed URL could carry a key later). */
export function feedReason(error: unknown): string {
  if (error instanceof PoolFeedError) return error.message.slice(0, 120);
  return "the feed could not be reached";
}
