import { ArrowUpRight, Droplets, Terminal, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SectionHeading } from '@/components/layout/Page';

const FEATURES = [
  {
    icon: Droplets,
    title: 'Recorded pools, not backtests',
    body: 'Replay one-second bars and thirty-second anchors from long-tail Solana pools. Stale ticks and quiet carry-forward stay in the tape, because hiding them makes every strategy look better.',
    link: '/docs#how-runs-work',
    linkLabel: 'How the tape works',
  },
  {
    icon: Zap,
    title: 'Shocks you can name',
    body: 'Drain, wick, rug, volume spike, stale feed. Choose the shock and the tick. The engine applies the same fills, fees and slippage to both worlds, so the delta is the shock.',
    link: '/docs#shocks',
    linkLabel: 'See the shock catalogue',
  },
  {
    icon: Terminal,
    title: 'Any agent over MCP',
    body: 'Claude, Cursor or your own loop. One bearer key opens the same operations over MCP and HTTP, with quota on every response and a stable error envelope you can retry.',
    link: '/docs#mcp',
    linkLabel: 'Connect an agent',
  },
] as const;

export function FeatureTiles() {
  return (
    <section id="product" className="border-b border-border py-16 sm:py-22" aria-labelledby="product-title">
      <div className="container-page">
        <SectionHeading eyebrow="Product" title="A stress lab for the long tail">
          <p id="product-title">Recorded market data, named shocks, and a report your agent can actually use.</p>
        </SectionHeading>

        <div className="mt-9 grid gap-4 md:grid-cols-3">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <article key={feature.title} className="group flex flex-col rounded-card border border-border bg-surface p-5 transition-colors hover:border-muted">
                <span className="grid h-9 w-9 place-items-center rounded-full border border-border bg-bg text-accent-text">
                  <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
                </span>
                <h3 className="mt-5 text-headline font-semibold tracking-tight">{feature.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-6 text-muted">{feature.body}</p>
                <Link to={feature.link} className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
                  {feature.linkLabel}
                  <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
