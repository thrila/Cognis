import { AlertTriangle, ArrowRight, BookOpen, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { CopyButton } from '@/components/ui/CopyButton';
import { Button, buttonClass } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { apiText } from '@/lib/api';

const MCP = `{
  "mcpServers": {
    "cognis": {
      "url": "https://<your-worker>/mcp",
      "headers": { "Authorization": "Bearer cg_..." }
    }
  }
}`;

const SHOCKS = [
  ['Drain', 'Removes quote liquidity in one tick, as a pull looks on-chain.'],
  ['Wick', 'Pushes the price through a band, then lets it snap back.'],
  ['Rug', 'Drains the pool and leaves the exit closed for the rest of the tape.'],
  ['Volume spike', 'Multiplies trade flow so slippage and fees bite harder.'],
  ['Stale feed', 'Freezes one pool for N ticks; the engine must not pretend it is fresh.'],
] as const;

export function DocsPage() {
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
      <div className="grid gap-10 lg:grid-cols-[220px_1fr]">
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <p className="eyebrow hidden lg:block">Guide</p>
          <nav aria-label="On this page" className="flex gap-2 overflow-x-auto pb-1 text-sm lg:mt-4 lg:block lg:space-y-1 lg:overflow-visible lg:pb-0">
            <a href="#how-runs-work" className="shrink-0 rounded-full border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">How runs work</a>
            <a href="#shocks" className="shrink-0 rounded-full border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">Shocks</a>
            <a href="#mcp" className="shrink-0 rounded-full border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">MCP setup</a>
            <a href="#live-guide" className="shrink-0 rounded-full border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">Live guide</a>
          </nav>
          <div className="mt-6 hidden rounded-card border border-border bg-surface p-4 lg:block">
            <p className="text-xs leading-5 text-muted">Every run in this build is simulated. No wallet signing, no funds.</p>
            <Link to="/keys" className={buttonClass('secondary', 'sm', 'mt-3 w-full')}>
              Get a key
            </Link>
          </div>
        </aside>

        <div className="min-w-0">
          <Badge tone="accent">Public guide</Badge>
          <h1 className="mt-3 text-title font-semibold tracking-tight">Read first, connect later.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted">
            Cognis is an agent-first simulator. The same operations are exposed over MCP and HTTP, the inputs are parsed
            with strict schemas, and every result says which tape, scenario and strategy version produced it.
          </p>

          <section id="how-runs-work" className="mt-10">
            <h2 className="flex items-center gap-2 text-headline font-semibold tracking-tight">
              <BookOpen aria-hidden="true" className="h-4 w-4 text-accent-text" />
              How runs work
            </h2>
            <div className="mt-3 space-y-3 text-sm leading-6 text-muted">
              <p>
                A tape is a recorded sequence of pool ticks. The engine reads the tape, applies a scenario (including
                one or more shocks), and runs the strategy version against the same fills and fees in both the calm and
                shocked worlds.
              </p>
              <p>
                A finished run returns metrics, behaviour checks, shock reactions and a stress score. The report is
                canonical JSON, hashed with SHA-256, and anchored on Solana devnet so a later reader can check it was not
                edited.
              </p>
              <p>
                Limits are per key: concurrent runs, daily runs and maximum replay length. The current values are in
                <code className="mx-1 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">get_guide</code>,
                and quota is appended to every API response.
              </p>
            </div>
          </section>

          <section id="shocks" className="mt-10">
            <h2 className="text-headline font-semibold tracking-tight">Shock catalogue</h2>
            <p className="mt-2 text-sm text-muted">A shock changes the world, never the strategy. That is what makes the delta readable.</p>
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
              Create a key, then add the server to your client. The endpoint speaks Streamable HTTP and exposes
              <code className="mx-1 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">get_guide</code>,
              the schemas and the examples as resources.
            </p>
            <div className="mt-4 overflow-hidden rounded-card border border-border bg-surface">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
                <span className="text-xs text-muted">mcp config</span>
                <CopyButton value={MCP} />
              </div>
              <pre className="overflow-x-auto bg-bg p-4 font-mono text-xs leading-6 text-muted"><code>{MCP}</code></pre>
            </div>
            <Link to="/keys" className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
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
                  <div className="h-3 w-2/3 rounded bg-surface-2" />
                  <div className="h-3 w-full rounded bg-surface-2" />
                  <div className="h-3 w-5/6 rounded bg-surface-2" />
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
