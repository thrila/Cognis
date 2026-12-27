import { TokenBTC, TokenETH, TokenSOL, TokenHYPE, TokenZEC, TokenNEAR, TokenJUP, TokenUNI, TokenSUI, TokenDOGE, TokenTRX, TokenBNB, TokenLTC, TokenLINK, TokenXRP, TokenUSDC, TokenUSDT, TokenRAY, TokenPYTH } from '@web3icons/react';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { signsOf } from '@/domain/asset';
import { fetchPoolLogos, knownPoolLogos, knownSymbolLogo, type PoolLogos } from '@/platform/token-logos';

type Web3TokenComponent = ComponentType<{ size?: number | string; variant?: 'branded' | 'mono' | 'background'; className?: string }>;

const WEB3_TOKENS: Readonly<Record<string, Web3TokenComponent>> = {
  BTC: TokenBTC,
  ETH: TokenETH,
  SOL: TokenSOL,
  HYPE: TokenHYPE,
  ZEC: TokenZEC,
  NEAR: TokenNEAR,
  JUP: TokenJUP,
  UNI: TokenUNI,
  SUI: TokenSUI,
  DOGE: TokenDOGE,
  TRX: TokenTRX,
  BNB: TokenBNB,
  LTC: TokenLTC,
  LINK: TokenLINK,
  XRP: TokenXRP,
  USDC: TokenUSDC,
  USDT: TokenUSDT,
  RAY: TokenRAY,
  PYTH: TokenPYTH,
  WSOL: TokenSOL,
};

export interface TokenLogoProps {
  readonly symbol: string | null | undefined;
  readonly logoUrl?: string | null | undefined;
  readonly size?: number;
  readonly className?: string;
}

/**
 * An asset's logo: the picture its pool came with, else its web3icons icon (shipped with the
 * site, so nothing is fetched), else its sign or letters (stocks, currencies, metals).
 */
export function TokenLogo({ symbol, logoUrl, size = 24, className = '' }: TokenLogoProps): ReactNode {
  const [imgFailed, setImgFailed] = useState(false);
  const upper = symbol?.trim().toUpperCase() ?? '';
  const Web3Icon = upper !== '' ? WEB3_TOKENS[upper] : undefined;
  const resolvedUrl = logoUrl ?? (Web3Icon === undefined ? knownSymbolLogo(symbol) : null);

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

  const signs = signsOf(upper);
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * (signs.join('').length > 3 ? 0.26 : signs.join('').length > 2 ? 0.3 : 0.4))) }}
      className={`inline-grid shrink-0 place-items-center rounded-full border border-border bg-surface-2 font-medium leading-none text-text ${className}`}
      aria-hidden="true"
    >
      {signs.join('')}
    </span>
  );
}

/** A universe as overlapping logos, the first on top. */
export function LogoStack({ symbols, size = 24, most = 6 }: { readonly symbols: readonly string[]; readonly size?: number; readonly most?: number }): ReactNode {
  return (
    <span className="inline-flex shrink-0 items-center" aria-hidden="true">
      {symbols.slice(0, most).map((s, i) => (
        <span key={s} className="inline-flex rounded-full ring-2 ring-bg" style={{ marginLeft: i === 0 ? 0 : -Math.round(size * 0.14), zIndex: most - i }}>
          <TokenLogo symbol={s} size={size} />
        </span>
      ))}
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
