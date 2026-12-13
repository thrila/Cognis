import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { KEY_PLACEHOLDER, mcpUrl, urlConfig } from '@/domain/mcp';
import { CopyButton } from '@/components/ui/CopyButton';
import { buttonClass } from '@/components/ui/Button';

const STEPS = [
  {
    title: 'Record a tape',
    body: 'The recorder fetches every trade in up to three pools from CoinGecko, builds one-second bars with a price anchor each minute, and stores the tape. Each trade is counted once, and every gap is written down.',
  },
  {
    title: 'Inject a shock',
    body: 'Pick a rug pull, liquidity drain, price wick, fake volume or stale feed, the pool it hits and the second it starts. The tape itself never changes.',
  },
  {
    title: 'Read the report',
    body: 'Get P&L, drawdown, behaviour checks, how the strategy reacted to each shock, and a stress score out of 100. The same inputs always give the same report hash.',
  },
] as const;

const SNIPPET = urlConfig(mcpUrl(window.location.origin), KEY_PLACEHOLDER);

export function HowItWorks() {
  return (
    <section id="how" className="border-b border-border py-16 sm:py-22" aria-labelledby="how-title">
      <div className="container-page">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.2fr]">
          <div>
            <p className="eyebrow">How it works</p>
            <h2 id="how-title" className="mt-2 text-title font-semibold tracking-tight text-balance">
              From a recorded tape to a report your agent can act on.
            </h2>
            <p className="mt-4 max-w-md text-sm leading-6 text-muted">
              Cognis never trades and never signs a swap. Every result names its tape, scenario, strategy version and
              report hash, so anyone can run it again and get the same answer.
            </p>
            <Link to="/docs" className={buttonClass('secondary', 'md', 'mt-6')}>
              Read the guide
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>

          <ol className="space-y-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-4 rounded-card border border-border bg-surface p-5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-border bg-bg text-xs font-semibold text-accent-text nums">
                  {index + 1}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-text">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div id="mcp-setup" className="mt-10 overflow-hidden rounded-card border border-border bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold">Connect over MCP</h3>
              <p className="text-xs text-muted">The same tools as <code className="font-mono">/api/v1</code>. Make a key on the Connect page.</p>
            </div>
            <CopyButton value={SNIPPET} label="Copy config" />
          </div>
          <pre className="overflow-x-auto bg-bg p-5 font-mono text-xs leading-6 text-muted">
            <code>{SNIPPET}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
