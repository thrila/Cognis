import { ArrowRight, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PairLogo, TokenLogo, usePoolLogos } from '@/components/ui/TokenLogo';
import { buttonClass } from '@/components/ui/Button';
import { SNAPSHOT_POOLS } from '@/data/tape-snapshot';
import { dexLabel, pairLabel } from '@/domain/tapes';
import { formatUsdText } from '@/lib/format';

const FACTS = [
  { value: '33', label: 'MCP & HTTP tools your agent calls directly' },
  { value: '1 s', label: 'bars recorded from CoinGecko Solana pools' },
  { value: '5', label: 'shocks: rug, drain, wick, fake vol, stale feed' },
  { value: 'SHA-256', label: 'deterministic report hash on every replay' },
] as const;

const ECOSYSTEM_TOKENS = ['SOL', 'USDC', 'USDT', 'JUP', 'RAY', 'PYTH'] as const;

export function Hero() {
  const poolLogos = usePoolLogos(SNAPSHOT_POOLS.map((p) => p.pool));

  return (
    <section className="relative overflow-hidden border-b border-border accent-wash">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-70" aria-hidden="true" />
      <img
        src="/brand/cognis-mark-light.png"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 top-10 hidden h-[420px] w-auto opacity-[0.04] lg:block"
      />
      <div className="container-page relative py-16 sm:py-24">
        <div className="mx-auto max-w-3xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1 text-caption text-muted">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-accent-text" />
            Deterministic playground for Solana trading agents · no real funds
          </p>
          <h1 className="mt-6 text-display font-semibold text-balance">
            Find the strategy that works
            <br className="hidden sm:block" /> before you trade it.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-muted">
            Your agent writes strategies as JSON data, replays them second-by-second on recorded CoinGecko Solana pools
            under rug pulls, drains, and stale feeds, and iterates until one holds up with a verifiable hash.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link to="/app/connect" className={buttonClass('primary', 'lg', 'w-full sm:w-auto')}>
              Connect your agent
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
            <a href="#two-worlds" className={buttonClass('secondary', 'lg', 'w-full sm:w-auto')}>
              Try the 5-shock simulator
            </a>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs text-muted">
            <span>Solana ecosystem &amp; long-tail pools:</span>
            <div className="inline-flex items-center -space-x-1.5">
              {ECOSYSTEM_TOKENS.map((sym) => (
                <TokenLogo key={sym} symbol={sym} size={22} className="ring-2 ring-bg" />
              ))}
            </div>
            <span className="text-border" aria-hidden="true">·</span>
            <span>Data by CoinGecko API</span>
          </div>
        </div>

        <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-3">
          {SNAPSHOT_POOLS.map((pool) => (
            <Link
              key={pool.pool}
              to="/tapes"
              className="group flex flex-col justify-between rounded-card border border-border bg-surface/95 p-4 transition-colors duration-150 hover:border-accent/60"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <PairLogo
                    poolAddress={pool.pool}
                    baseSymbol={pool.base_symbol}
                    quoteSymbol={pool.quote_symbol}
                    logos={poolLogos[pool.pool]}
                    size={28}
                  />
                  <div>
                    <div className="text-sm font-semibold text-text">{pairLabel(pool) ?? 'Solana pool'}</div>
                    <div className="text-[11px] text-muted">{pool.dex === null ? 'Solana DEX' : dexLabel(pool.dex)} · {pool.fee_bps} bps</div>
                  </div>
                </div>
                <ArrowUpRight aria-hidden="true" className="h-4 w-4 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent-text" />
              </div>
              <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border pt-3 text-[11px] nums">
                <div>
                  <dt className="text-muted">Price</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text">${Number(pool.price_usd).toFixed(pool.price_usd.startsWith('0.00') ? 5 : 3)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Liquidity</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text">{formatUsdText(pool.liquidity_usd)}</dd>
                </div>
                <div>
                  <dt className="text-muted">24h vol</dt>
                  <dd className="mt-0.5 font-mono font-medium text-accent-text">{formatUsdText(pool.volume_24h_usd)}</dd>
                </div>
              </dl>
            </Link>
          ))}
        </div>

        <div className="mx-auto mt-6 grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FACTS.map((fact) => (
            <div key={fact.label} className="rounded-card border border-border bg-surface/80 px-4 py-3">
              <div className="font-mono text-sm font-semibold text-accent-text nums">{fact.value}</div>
              <div className="mt-1 text-xs leading-5 text-muted">{fact.label}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
