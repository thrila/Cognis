import { z } from 'zod';

// CoinGecko / GeckoTerminal token logo lookup for Solana pools.
// Checked-in URLs cover the recorded snapshot pools immediately on first paint; any newly
// recorded pool is resolved on demand from CoinGecko's public on-chain pool endpoint and
// cached for the session.

export interface PoolLogos {
  readonly baseLogoUrl: string | null;
  readonly quoteLogoUrl: string | null;
}

const KNOWN_SYMBOL_LOGOS: Readonly<Record<string, string>> = {
  UOF: 'https://assets.geckoterminal.com/kw9e3b6pfo6ecewwsf3yypvvxe2p',
  NBR: 'https://assets.geckoterminal.com/kngtj3c0x1xvzt40bdfrv9rbwcb7',
  PREDICT: 'https://assets.geckoterminal.com/9plokjfzf7t1ayw064e1143e3erm',
  SOL: 'https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989',
};

const KNOWN_POOL_LOGOS: Readonly<Record<string, PoolLogos>> = {
  A8VhhAW1csun1CSdoeRYH8giZu8ZU8h4Swdj9cbjVGuP: {
    baseLogoUrl: KNOWN_SYMBOL_LOGOS['UOF'] ?? null,
    quoteLogoUrl: KNOWN_SYMBOL_LOGOS['SOL'] ?? null,
  },
  BRYMedvYCpZtps3xdzrU3dWsi37eTZeqw6bZkAWvGNWU: {
    baseLogoUrl: KNOWN_SYMBOL_LOGOS['NBR'] ?? null,
    quoteLogoUrl: KNOWN_SYMBOL_LOGOS['SOL'] ?? null,
  },
  '4P1nKjnW8enijMRD7r9ueJT4ZuKrfRddC7K5boqTdyUy': {
    baseLogoUrl: KNOWN_SYMBOL_LOGOS['PREDICT'] ?? null,
    quoteLogoUrl: KNOWN_SYMBOL_LOGOS['SOL'] ?? null,
  },
};

export const knownSymbolLogo = (symbol: string | null | undefined): string | null => {
  if (symbol === null || symbol === undefined) return null;
  return KNOWN_SYMBOL_LOGOS[symbol.toUpperCase()] ?? null;
};

export const knownPoolLogos = (poolAddress: string): PoolLogos | null => KNOWN_POOL_LOGOS[poolAddress] ?? null;

const TokenIncludeSchema = z.object({
  id: z.string(),
  attributes: z.object({
    image_url: z.string().nullable().optional(),
  }),
});

const PoolItemSchema = z.object({
  attributes: z.object({
    address: z.string(),
  }),
  relationships: z.object({
    base_token: z.object({ data: z.object({ id: z.string() }) }),
    quote_token: z.object({ data: z.object({ id: z.string() }) }),
  }),
});

const MultiPoolResponseSchema = z.object({
  data: z.array(PoolItemSchema),
  included: z.array(TokenIncludeSchema).optional(),
});

const cache = new Map<string, PoolLogos>(Object.entries(KNOWN_POOL_LOGOS));

const isSafeUrl = (url: string | null | undefined): string | null => {
  if (typeof url !== 'string' || !url.startsWith('https://')) return null;
  if (url.includes('missing.png')) return null;
  return url;
};

/** Fetches CoinGecko/GeckoTerminal token logos for any uncached Solana pool addresses. */
export async function fetchPoolLogos(poolAddresses: readonly string[]): Promise<Readonly<Record<string, PoolLogos>>> {
  const missing = poolAddresses.filter((addr) => addr.length >= 32 && !cache.has(addr)).slice(0, 30);
  if (missing.length > 0) {
    try {
      const joined = missing.map(encodeURIComponent).join(',');
      const res = await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/multi/${joined}?include=base_token,quote_token`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const parsed = MultiPoolResponseSchema.safeParse(await res.json());
        if (parsed.success) {
          const images = new Map<string, string | null>();
          for (const inc of parsed.data.included ?? []) {
            images.set(inc.id, isSafeUrl(inc.attributes.image_url));
          }
          for (const item of parsed.data.data) {
            cache.set(item.attributes.address, {
              baseLogoUrl: images.get(item.relationships.base_token.data.id) ?? null,
              quoteLogoUrl: images.get(item.relationships.quote_token.data.id) ?? null,
            });
          }
        }
      }
    } catch {
      // Network failures are non-fatal; TokenLogo falls back to @web3icons/react or a monogram.
    }
  }
  const out: Record<string, PoolLogos> = {};
  for (const addr of poolAddresses) {
    const found = cache.get(addr);
    if (found !== undefined) out[addr] = found;
  }
  return out;
}
