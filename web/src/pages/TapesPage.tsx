import { AlertTriangle, ArrowRight, RefreshCw, Radio } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { Badge, SimulatedBadge } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { DEMO_POOLS, DEMO_POOL_META, DEMO_TAPES } from '@/data/demo';
import { apiRequest } from '@/lib/api';
import { formatUsdText } from '@/lib/format';
import { PoolsSchema, TapesSchema, type Pool, type Tape } from '@/lib/schemas';

const shortId = (value: string): string => (value.length > 16 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value);

const when = (timestamp: number): string =>
  new Date(timestamp).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  });

interface ViewState {
  readonly mode: 'sample' | 'live';
  readonly pools: readonly Pool[];
  readonly tapes: readonly Tape[];
}

export function TapesPage() {
  usePageTitle('Sample tapes');
  const auth = useAuth();
  const [view, setView] = useState<ViewState>({ mode: 'sample', pools: DEMO_POOLS, tapes: DEMO_TAPES });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLive = useCallback(async () => {
    if (auth.apiKey === null) {
      setError('Add a session key on the API keys page first.');
      return;
    }
    setLoading(true);
    setError(null);
    const [pools, tapes] = await Promise.all([
      apiRequest('/api/v1/pools', PoolsSchema, { key: auth.apiKey }),
      apiRequest('/api/v1/tapes', TapesSchema, { key: auth.apiKey }),
    ]);
    setLoading(false);
    if (!pools.ok) {
      setError(pools.message);
      return;
    }
    if (!tapes.ok) {
      setError(tapes.message);
      return;
    }
    setView({ mode: 'live', pools: pools.value, tapes: tapes.value });
  }, [auth.apiKey]);

  return (
    <Page>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Catalog</p>
          <h1 className="mt-2 text-title font-semibold tracking-tight">Recorded and sample tapes</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted">
            {view.mode === 'live'
              ? "Your Worker's latest pools and tapes, read with your own key. Nothing here is simulated."
              : 'The table below is a fixed sample fixture, labelled where it matters. Reading it needs no account. A session key adds the live catalog from your Worker, scoped to your own tapes.'}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {view.mode === 'sample' ? <SimulatedBadge /> : <Badge tone="gain">Live from your Worker</Badge>}
          {auth.apiKey !== null ? (
            <Button variant="secondary" size="sm" loading={loading} onClick={() => void loadLive()} icon={<RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}>
              Load live catalog
            </Button>
          ) : auth.configured && !auth.authenticated ? (
            <Button variant="secondary" size="sm" onClick={auth.login} icon={<Radio aria-hidden="true" className="h-3.5 w-3.5" />}>
              Sign in for live data
            </Button>
          ) : (
            <Link to="/keys" className={buttonClass('secondary', 'sm')}>
              Add a session key
            </Link>
          )}
        </div>
      </div>

      {error === null ? null : (
        <div className="mt-5 flex items-start gap-2 rounded-card border border-warn bg-surface p-4 text-sm text-warn" role="alert">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p>{error}</p>
            <button type="button" onClick={() => void loadLive()} className="mt-1 text-xs underline underline-offset-4">
              Retry
            </button>
          </div>
        </div>
      )}

      <div className="mt-8 overflow-hidden rounded-card border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold">Pools</h2>
          <span className="text-xs text-muted">{view.pools.length} pools · {view.mode === 'live' ? 'prices are display strings from the API' : 'sample prices are display strings'}</span>
        </div>
        <p className="border-b border-border px-5 py-2 text-xs text-muted sm:hidden">Swipe the table sideways for liquidity, volume and fees.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <caption className="sr-only">Pools in the {view.mode === 'live' ? 'live' : 'sample'} tape catalog</caption>
            <thead className="bg-surface-2 text-xs text-muted">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-medium">Pool</th>
                <th scope="col" className="px-5 py-2.5 font-medium">DEX</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">Price</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">Liquidity</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">24h volume</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">Fee</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {view.pools.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-sm text-muted">
                    {view.mode === 'live'
                      ? 'No pools recorded yet. Record a tape with the CLI, then reload the live catalog.'
                      : 'No sample pools are available.'}
                  </td>
                </tr>
              ) : null}
              {view.pools.map((pool) => {
                const meta = DEMO_POOL_META[pool.pool];
                const approximate = meta?.approximate ?? pool.stale_ticks > 0;
                return (
                  <tr key={pool.pool} className="border-t border-border">
                    <td className="px-5 py-3">
                      <div className="font-medium text-text">{meta?.pair ?? shortId(pool.pool)}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted">
                        {meta !== undefined && meta.pair !== pool.pool ? shortId(pool.pool) : pool.tape}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-muted">{meta?.dex ?? 'recorded'}</td>
                    <td className="px-5 py-3 text-right nums">${pool.price_usd}</td>
                    <td className="px-5 py-3 text-right nums">{formatUsdText(pool.liquidity_usd)}</td>
                    <td className="px-5 py-3 text-right nums">{formatUsdText(pool.volume_24h_usd)}</td>
                    <td className="px-5 py-3 text-right nums">{pool.fee_bps} bps</td>
                    <td className="px-5 py-3">
                      {pool.stale_ticks > 0 ? (
                        <Badge tone="warn">Stale {pool.stale_ticks}s</Badge>
                      ) : approximate ? (
                        <Badge tone="warn">Approximate</Badge>
                      ) : (
                        <Badge tone="gain">Fresh</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {view.tapes.length === 0 ? (
          <p className="rounded-card border border-border bg-surface p-5 text-sm text-muted sm:col-span-2 lg:col-span-3">
            {view.mode === 'live' ? 'No tapes recorded yet.' : 'No sample tapes are available.'}
          </p>
        ) : null}
        {view.tapes.map((tape) => (
          <article key={tape.id} className="rounded-card border border-border bg-surface p-5">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-sm font-semibold text-text">{tape.name}</h2>
              <Badge tone={tape.status === 'done' ? 'gain' : 'warn'}>{tape.status === 'done' ? 'Done' : 'Recording'}</Badge>
            </div>
            <dl className="mt-4 space-y-2 text-xs text-muted">
              <div className="flex justify-between gap-3">
                <dt>Tape</dt>
                <dd className="font-mono text-text">{shortId(tape.id)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Pools</dt>
                <dd className="nums text-text">{tape.pools.length}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Tick</dt>
                <dd className="nums text-text">{tape.tick_seconds}s</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Last tick</dt>
                <dd className="nums text-text">{tape.last_tick ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Started</dt>
                <dd className="text-text">{when(tape.started_at)}</dd>
              </div>
            </dl>
          </article>
        ))}
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>
          {view.mode === 'live' ? 'Live rows come from' : 'Sample rows are fixed fixtures. Live rows come from'}{' '}
          <code className="font-mono">/api/v1/pools</code> and <code className="font-mono">/api/v1/tapes</code>.
        </span>
        <Link to="/docs" className="inline-flex items-center gap-1 text-accent-text hover:underline">
          Read the guide <ArrowRight aria-hidden="true" className="h-3 w-3" />
        </Link>
      </div>
    </Page>
  );
}
