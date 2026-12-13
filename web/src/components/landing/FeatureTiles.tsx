import { ArrowUpRight, Droplets, Terminal, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SectionHeading } from '@/components/layout/Page';

const FEATURES = [
  {
    icon: Terminal,
    title: 'Built for agents to call',
    body: 'Claude, Cursor or any MCP client. Your agent writes strategies as data, starts runs, and reads and compares the reports through the same tools over MCP and HTTP. Every error says how to fix it, so the agent can fix it.',
    link: '/docs#mcp',
    linkLabel: 'Connect your agent',
  },
  {
    icon: Droplets,
    title: 'Recorded markets',
    body: 'Every trade in a Solana pool, recorded and rolled into one-second bars. Quiet seconds and seconds the recorder missed stay in the tape, marked as such: hiding them makes every strategy look better.',
    link: '/docs#how-runs-work',
    linkLabel: 'How the tape works',
  },
  {
    icon: Zap,
    title: 'Five stress tests',
    body: 'Liquidity drain, price wick, rug pull, fake volume and stale feed. Pick the pool and the second it starts, or start it when your strategy first opens a position. Fills, fees and slippage follow the shocked pool.',
    link: '/docs#shocks',
    linkLabel: 'See the stress tests',
  },
] as const;

export function FeatureTiles() {
  return (
    <section id="product" className="border-b border-border py-16 sm:py-22" aria-labelledby="product-title">
      <div className="container-page">
        <SectionHeading eyebrow="Product" title="Everything your agent needs to find a strategy that works">
          <p id="product-title">Real recorded markets, stress tests on demand, and reports written for an agent to read and compare.</p>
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
