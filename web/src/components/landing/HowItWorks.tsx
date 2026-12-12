import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CopyButton } from '@/components/ui/CopyButton';
import { buttonClass } from '@/components/ui/Button';

const STEPS = [
  {
    title: 'Record a tape',
    body: 'The recorder listens to the CoinGecko WebSocket, keeps one-second bars and thirty-second REST anchors, and writes a deduped tape to D1 and R2.',
  },
  {
    title: 'Inject a shock',
    body: 'Pick a drain, wick, rug, volume spike or stale feed, then the tick it lands. The engine applies it to the same tape under the same rules.',
  },
  {
    title: 'Read the report',
    body: 'Get metrics, behaviour checks, shock reactions and a stress score. The canonical JSON is hashed and anchored on Solana devnet.',
  },
] as const;

const SNIPPET = `{
  "mcpServers": {
    "cognis": {
      "url": "https://<your-worker>/mcp",
      "headers": {
        "Authorization": "Bearer cg_..."
      }
    }
  }
}`;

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
              No live trading, no wallet signatures for swaps, no realized P&amp;L. Cognis is a simulator with a paper
              trail: the tape, the scenario, the strategy version and the report hash are all in the answer.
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
              <p className="text-xs text-muted">Same operations as <code className="font-mono">/api/v1</code>. One bearer key per account.</p>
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
