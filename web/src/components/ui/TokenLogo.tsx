import { TokenBNB, TokenBTC, TokenDOGE, TokenETH, TokenJUP, TokenPYTH, TokenRAY, TokenSOL, TokenUSDC, TokenUSDT, TokenXRP } from '@web3icons/react';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { fetchPoolLogos, knownPoolLogos, knownSymbolLogo, type PoolLogos } from '@/platform/token-logos';

type Web3TokenComponent = ComponentType<{ size?: number | string; variant?: 'branded' | 'mono' | 'background'; className?: string }>;

const WEB3_TOKENS: Readonly<Record<string, Web3TokenComponent>> = {
  BTC: TokenBTC,
  ETH: TokenETH,
  BNB: TokenBNB,
  XRP: TokenXRP,
  DOGE: TokenDOGE,
  SOL: TokenSOL,
  WSOL: TokenSOL,
  USDC: TokenUSDC,
  USDT: TokenUSDT,
  JUP: TokenJUP,
  RAY: TokenRAY,
  PYTH: TokenPYTH,
};

export interface TokenLogoProps {
  readonly symbol: string | null | undefined;
  readonly logoUrl?: string | null | undefined;
  readonly size?: number;
  readonly className?: string;
}

/**
 * Displays a token logo with a 3-tier fallback chain:
 * 1. Real CoinGecko / GeckoTerminal `image_url` (covers long-tail Solana tokens)
 * 2. `@web3icons/react` vector icon for major Solana ecosystem tokens
 * 3. Crisp monogram badge using design-system tokens (never a broken image icon)
 */
export function TokenLogo({ symbol, logoUrl, size = 24, className = '' }: TokenLogoProps): ReactNode {
  const [imgFailed, setImgFailed] = useState(false);
  const upper = symbol?.trim().toUpperCase() ?? '';
  const Web3Icon = upper !== '' ? WEB3_TOKENS[upper] : undefined;
  const resolvedUrl = logoUrl ?? knownSymbolLogo(symbol);

  if (resolvedUrl !== null && !imgFailed) {
    return (
      <img
        src={resolvedUrl}
        alt={upper !== '' ? `${upper} logo` : ''}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-full border border-border bg-surface-2 object-cover ${className}`}
      />
    );
  }

  if (Web3Icon !== undefined) {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-grid shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-surface-2 ${className}`}
        aria-hidden="true"
      >
        <Web3Icon size={Math.round(size * 0.78)} variant="branded" />
      </span>
    );
  }

  const initials = upper.slice(0, 2) || '?';
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}
      className={`inline-grid shrink-0 place-items-center rounded-full border border-border bg-surface-2 font-mono font-semibold text-accent-text ${className}`}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export interface PairLogoProps {
  readonly poolAddress?: string;
  readonly baseSymbol: string | null | undefined;
  readonly quoteSymbol: string | null | undefined;
  readonly logos?: PoolLogos | null | undefined;
  readonly size?: number;
}

/** Overlapping base + quote token icons for a Solana liquidity pool pair. */
export function PairLogo({ poolAddress, baseSymbol, quoteSymbol, logos, size = 26 }: PairLogoProps): ReactNode {
  const fallback = poolAddress !== undefined ? knownPoolLogos(poolAddress) : null;
  const resolved = logos ?? fallback;
  const quoteSize = Math.max(16, Math.round(size * 0.72));

  return (
    <span className="relative inline-flex shrink-0 items-center" style={{ width: size + Math.round(quoteSize * 0.62), height: size }}>
      <TokenLogo symbol={baseSymbol} logoUrl={resolved?.baseLogoUrl} size={size} className="z-10 ring-2 ring-surface" />
      <TokenLogo
        symbol={quoteSymbol}
        logoUrl={resolved?.quoteLogoUrl}
        size={quoteSize}
        className="-ml-2 self-end ring-2 ring-surface"
      />
    </span>
  );
}

/** Resolves CoinGecko token logos for a list of Solana pool addresses. */
export function usePoolLogos(poolAddresses: readonly string[]): Readonly<Record<string, PoolLogos>> {
  const key = poolAddresses.join(',');
  const [map, setMap] = useState<Readonly<Record<string, PoolLogos>>>(() => {
    const initial: Record<string, PoolLogos> = {};
    for (const addr of poolAddresses) {
      const known = knownPoolLogos(addr);
      if (known !== null) initial[addr] = known;
    }
    return initial;
  });

  useEffect(() => {
    if (key === '') return;
    let cancelled = false;
    void fetchPoolLogos(key.split(',')).then((next) => {
      if (!cancelled) setMap(next);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return map;
}
