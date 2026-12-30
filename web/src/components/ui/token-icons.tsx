import { TokenBTC, TokenETH, TokenSOL, TokenHYPE, TokenZEC, TokenNEAR, TokenJUP, TokenUNI, TokenSUI, TokenDOGE, TokenTRX, TokenBNB, TokenLTC, TokenLINK, TokenXRP, TokenUSDC, TokenUSDT, TokenRAY, TokenPYTH } from '@web3icons/react';
import type { ComponentType, ReactNode } from 'react';

// The tokens' own marks. Their drawings are large, so they are a script of their own (TokenLogo.tsx).
type Web3TokenComponent = ComponentType<{ size?: number | string; variant?: 'branded' | 'mono' | 'background'; className?: string }>;

export const WEB3_TOKENS: Readonly<Record<string, Web3TokenComponent>> = {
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

export default function TokenIcon({ symbol, size }: { readonly symbol: string; readonly size: number }): ReactNode {
  const Icon = Object.hasOwn(WEB3_TOKENS, symbol) ? WEB3_TOKENS[symbol] : undefined;
  return Icon === undefined ? null : <Icon size={size} variant="branded" />;
}
