import { ArrowRight, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Mark } from '@/components/brand/Wordmark';
import { buttonClass } from '@/components/ui/Button';

const FACTS = [
  { value: 'MCP', label: 'tools your agent calls itself, also over HTTP' },
  { value: '1 s', label: 'bars recorded from real Solana pools' },
  { value: '5', label: 'stress tests: drain, wick, rug, fake volume, stale feed' },
] as const;

export function Hero() {
  return (
    <section className="relative overflow-hidden accent-wash">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-70" aria-hidden="true" />
      <img
        src="/brand/cognis-mark-light.png"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 top-10 hidden h-[420px] w-auto opacity-[0.04] lg:block"
      />
      <div className="container-page relative py-20 sm:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-caption text-muted">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-accent-text" />
            A playground for trading agents · no real funds
          </p>
          <h1 className="mt-6 text-display font-semibold text-balance">
            Find the strategy that works
            <br className="hidden sm:block" /> before you trade it.
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-base leading-7 text-muted">
            Cognis is a playground for trading agents. Your agent tries strategy after strategy on recorded Solana
            markets, calm and under stress, and compares the results until one holds up. Then you take that one to the
            market.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link to="/app/connect" className={buttonClass('primary', 'lg', 'w-full sm:w-auto')}>
              Connect your agent
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
            <a href="#two-worlds" className={buttonClass('secondary', 'lg', 'w-full sm:w-auto')}>
              See a sample test
            </a>
          </div>
          <p className="mt-4 text-xs text-muted">The sample test below needs no account.</p>
        </div>

        <div className="mx-auto mt-14 grid max-w-2xl gap-3 sm:grid-cols-3">
          {FACTS.map((fact) => (
            <div key={fact.label} className="flex items-center gap-3 rounded-card border border-border bg-surface px-4 py-3 sm:flex-col sm:items-start sm:gap-1">
              <Mark size={18} className="opacity-80" />
              <div className="text-left">
                <div className="text-sm font-semibold nums">{fact.value}</div>
                <div className="text-xs text-muted">{fact.label}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
