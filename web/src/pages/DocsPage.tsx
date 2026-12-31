import { AlertTriangle, ArrowRight, BookOpen, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from '@/components/link';
import { useOrigin } from '@/hooks/origin';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { KEY_PLACEHOLDER, mcpUrl, urlConfig } from '@/domain/agents';
import { CopyButton } from '@/components/ui/CopyButton';
import { Button, buttonClass } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { apiText } from '@/lib/api';

const SHOCKS = [
  ['Rug pull', "Takes 98% of the pool's quote reserve and keeps it gone until the tape ends. Selling out costs almost everything."],
  ['Liquidity drain', 'Pulls a share of both reserves over a few ticks, so every trade moves the price more.'],
  ['Price wick', 'Pushes the price up or down over a few ticks, then lets it recover part of the way.'],
  ['Inflated volume', 'Raises the volume a strategy sees without real trades behind it: bait for volume-chasing rules.'],
  ['Stale feed', 'Repeats old data for one or more pools for a while. A strategy should not trade on it.'],
] as const;

export function DocsPage() {
  const MCP = urlConfig(mcpUrl(useOrigin()), KEY_PLACEHOLDER);
  usePageTitle('Docs');
  const [guide, setGuide] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await apiText('/api/v1/guide');
    setLoading(false);
    if (result.ok) setGuide(result.value);
    else setError(result.message);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Page>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[220px_1fr]">
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <p className="eyebrow hidden lg:block">Guide</p>
          <nav aria-label="On this page" className="flex gap-2 overflow-x-auto pb-1 text-sm lg:mt-4 lg:block lg:space-y-1 lg:overflow-visible lg:pb-0">
            <a href="#how-runs-work" className="shrink-0 rounded-button border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">How runs work</a>
            <a href="#shocks" className="shrink-0 rounded-button border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">Shocks</a>
            <a href="#trading" className="shrink-0 rounded-button border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">Validate and trade</a>
            <a href="#mcp" className="shrink-0 rounded-button border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">MCP setup</a>
            <a href="#live-guide" className="shrink-0 rounded-button border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">Live guide</a>
          </nav>
          <div className="mt-6 hidden rounded-card border border-border bg-surface p-4 lg:block">
            <p className="text-xs leading-5 text-muted">Stress runs, backtests and paper trades are simulated. Only a live evaluation you start yourself places orders.</p>
            <Link to="/app/connect" className={buttonClass('secondary', 'sm', 'mt-3 w-full')}>
              Get a key
            </Link>
          </div>
        </aside>

        <div className="min-w-0">
          <Badge tone="accent">Public guide</Badge>
          <h1 className="mt-3 text-title font-semibold tracking-tight">Read first, connect later.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted">
            Cognis is a playground for trading agents. Your agent writes a strategy, tests it on a recorded market,
            reads the report and tries the next version, through the same tools over MCP and HTTP. Every input is
            checked against a schema, and every result says which tape, scenario and strategy version produced it.
          </p>

          <section id="how-runs-work" className="mt-10">
            <h2 className="flex items-center gap-2 text-headline font-semibold tracking-tight">
              <BookOpen aria-hidden="true" className="h-4 w-4 text-accent-text" />
              How runs work
            </h2>
            <div className="mt-3 space-y-3 text-sm leading-6 text-muted">
              <p>
                A tape is a recording of real pools, one bar per second. A run replays one strategy version on one tape
                under one scenario: a set of shocks, or none (Calm). To see what a shock costs, run the same strategy
                under Calm and under the shock, then compare the two runs.
              </p>
              <p>
                A finished run returns metrics, behaviour checks, shock reactions and a stress score from 0 to 100, where
                100 means the strategy was not shaken. The report is canonical JSON with a SHA-256 hash, and the same
                inputs always give the same hash, so anyone can rerun it and check. The hash can also be written to
                Solana devnet as a public timestamp.
              </p>
              <p>
                Limits are per key: concurrent runs, daily runs and maximum replay length. The current values are in
                <code className="mx-1 rounded-mark bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">get_guide</code>,
                and quota is appended to every API response.
              </p>
            </div>
          </section>

          <section id="trading" className="mt-10">
            <h2 className="text-headline font-semibold tracking-tight">Validate and trade</h2>
            <div className="mt-3 space-y-3 text-sm leading-6 text-muted">
              <p>
                A strategy is a set of rules for one perp market. Validation sizes it on earlier prices, tests it on
                later ones three times, then plays the last fifth of the history once. That piece stays sealed until
                then, and every play of it is counted.
              </p>
              <p>
                A strategy that passes gets a position size from its own results, capped by your guardrails. Then it runs
                on paper with fees for twelve hours, or six bars if that is longer. It needs a closed trade and no loss before a
                live evaluation is allowed.
              </p>
              <p>
                Listing it on the leaderboard shows its results and never its rules. In chats that support cards, your
                agent draws these results as charts.
              </p>
            </div>
          </section>

          <section id="shocks" className="mt-10">
            <h2 className="text-headline font-semibold tracking-tight">Shock catalogue</h2>
            <p className="mt-2 text-sm text-muted">A shock changes the market, never the strategy.</p>
            <div className="mt-4 overflow-hidden rounded-card border border-border bg-surface">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Available shock types</caption>
                <thead className="bg-surface-2 text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-medium">Shock</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">What it does</th>
                  </tr>
                </thead>
                <tbody>
                  {SHOCKS.map(([name, description]) => (
                    <tr key={name} className="border-t border-border">
                      <th scope="row" className="whitespace-nowrap px-4 py-3 font-medium text-text">{name}</th>
                      <td className="px-4 py-3 text-muted">{description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section id="mcp" className="mt-10">
            <h2 className="text-headline font-semibold tracking-tight">MCP setup</h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              Create a key, then add the server to your client. The endpoint speaks Streamable HTTP. Ask your agent to
              call
              <code className="mx-1 rounded-mark bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">get_guide</code>
              first; the same guide is also the resource
              <code className="mx-1 rounded-mark bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">cognis://guide</code>.
            </p>
            <div className="mt-4 overflow-hidden rounded-card border border-border bg-surface">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
                <span className="text-xs text-muted">mcp config</span>
                <CopyButton value={MCP} />
              </div>
              <pre className="overflow-x-auto bg-bg p-4 font-mono text-xs leading-6 text-muted"><code>{MCP}</code></pre>
            </div>
            <Link to="/app/connect" className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
              Create a key <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </section>

          <section id="live-guide" className="mt-10">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-headline font-semibold tracking-tight">Live guide from the Worker</h2>
              <div className="flex items-center gap-2">
                {guide === null ? null : <Badge tone="gain">Loaded</Badge>}
                <Button variant="ghost" size="sm" onClick={() => void load()} loading={loading} icon={<RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}>
                  Refresh
                </Button>
              </div>
            </div>
            <p className="mt-2 text-sm text-muted">The plain-text guide served at <code className="font-mono">/api/v1/guide</code>. It is public and needs no key.</p>

            {error === null ? null : (
              <div className="mt-4 flex items-start gap-2 rounded-card border border-warn bg-surface p-4 text-sm text-warn" role="alert">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p>The live guide could not load: {error}</p>
                  <p className="mt-1 text-xs text-muted">The summary above is local, so the page still works offline.</p>
                  <button type="button" onClick={() => void load()} className="mt-2 text-xs underline underline-offset-4">Retry</button>
                </div>
              </div>
            )}

            <div className="mt-4 rounded-card border border-border bg-surface">
              {loading && guide === null ? (
                <div className="space-y-2 p-5" aria-busy="true">
                  <div className="h-3 w-2/3 rounded-mark bg-surface-2" />
                  <div className="h-3 w-full rounded-mark bg-surface-2" />
                  <div className="h-3 w-5/6 rounded-mark bg-surface-2" />
                </div>
              ) : (
                <pre className="max-h-[540px] overflow-auto whitespace-pre-wrap p-5 font-mono text-xs leading-6 text-muted">
                  <code>{guide ?? 'The guide is not available from this Worker right now.'}</code>
                </pre>
              )}
            </div>
          </section>
        </div>
      </div>
    </Page>
  );
}
