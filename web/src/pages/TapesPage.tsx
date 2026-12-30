import { AlertTriangle, ArrowRight, ArrowUpRight, RefreshCw } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link } from '@/components/link';
import { useApiKey } from '@/hooks/data';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { Badge } from '@/components/ui/Badge';
import { Button, buttonClass } from '@/components/ui/Button';
import { PairLogo, usePoolLogos } from '@/components/ui/TokenLogo';
import { SNAPSHOT_DATE, SNAPSHOT_POOLS, SNAPSHOT_TAPES } from '@/data/tape-snapshot';
import { dexLabel, isSynthetic, missingSeconds, pairLabel, poolPage, poolStatus, tapeLength } from '@/domain/tapes';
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
  readonly mode: 'snapshot' | 'current';
  readonly pools: readonly Pool[];
  readonly tapes: readonly Tape[];
}

export function TapesPage() {
  usePageTitle('Tapes');
  const apiKey = useApiKey();
  const [view, setView] = useState<ViewState>({ mode: 'snapshot', pools: SNAPSHOT_POOLS, tapes: SNAPSHOT_TAPES });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCurrent = useCallback(async () => {
    if (apiKey === null) {
      setError('Sign in first to load the current catalog.');
      return;
    }
    setLoading(true);
    setError(null);
    const [pools, tapes] = await Promise.all([
      apiRequest('/api/v1/pools', PoolsSchema, { key: apiKey }),
      apiRequest('/api/v1/tapes', TapesSchema, { key: apiKey }),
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
    setView({ mode: 'current', pools: pools.value, tapes: tapes.value });
  }, [apiKey]);

  const poolTape = view.tapes.find((tape) => tape.id === view.pools[0]?.tape) ?? null;
  const poolLogos = usePoolLogos(view.pools.map((p) => p.pool));

  return (
    <Page>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Catalog</p>
          <h1 className="mt-2 text-title font-semibold tracking-tight">Tapes your agent can test on</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted">
            A tape is a market your agent can replay: Solana pools, one bar per second, recorded live or generated for testing. Stress tests are added when a run starts,
            so the tape itself never changes.{' '}
            {view.mode === 'current'
              ? 'This is the current catalog.'
              : `This is the catalog as it stood on ${SNAPSHOT_DATE}. ${apiKey === null ? 'Sign in to load the current one.' : 'Load the current one with the button.'}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {view.mode === 'snapshot' ? <Badge>Snapshot · {SNAPSHOT_DATE}</Badge> : <Badge tone="gain">Current</Badge>}
          {apiKey !== null ? (
            <Button variant="secondary" size="sm" loading={loading} onClick={() => void loadCurrent()} icon={<RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}>
              Load current catalog
            </Button>
          ) : (
            <Link to="/app/sign-in" className={buttonClass('secondary', 'sm')}>
              Sign in
            </Link>
          )}
        </div>
      </div>

      {error === null ? null : (
        <div className="mt-5 flex items-start gap-2 rounded-card border border-warn bg-surface p-4 text-sm text-warn" role="alert">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p>{error}</p>
            <button type="button" onClick={() => void loadCurrent()} className="mt-1 text-xs underline underline-offset-4">
              Retry
            </button>
          </div>
        </div>
      )}

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {view.tapes.length === 0 ? (
          <p className="rounded-card border border-border bg-surface p-5 text-sm text-muted sm:col-span-2 lg:col-span-3">No tapes yet.</p>
        ) : null}
        {view.tapes.map((tape) => {
          const synthetic = isSynthetic(tape.started_at);
          const missing = missingSeconds(tape.started_at, tape.ended_at, tape.last_tick, tape.tick_seconds);
          return (
            <article key={tape.id} className="rounded-card border border-border bg-surface p-5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-sm font-semibold text-text">{tape.name}</h2>
                <Badge tone={tape.status === 'done' ? 'neutral' : 'warn'}>{tape.status === 'done' ? 'Done' : 'Recording'}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted">{synthetic ? 'Synthetic: generated, not recorded' : 'Recorded from live pools'}</p>
              <dl className="mt-4 space-y-2 text-xs text-muted">
                <div className="flex justify-between gap-3">
                  <dt>Tape</dt>
                  <dd className="font-mono text-text">{tape.id}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Pools</dt>
                  <dd className="nums text-text">{tape.pools.length}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Length</dt>
                  <dd className="nums text-text">{tapeLength(tape.last_tick, tape.tick_seconds)}</dd>
                </div>
                {synthetic ? null : (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt>Started</dt>
                      <dd className="text-text">{when(tape.started_at)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>Ended</dt>
                      <dd className="text-text">{tape.ended_at === null ? 'still recording' : when(tape.ended_at)}</dd>
                    </div>
                  </>
                )}
              </dl>
              {missing >= 60 ? (
                <p className="mt-3 border-t border-border pt-3 text-xs leading-5 text-warn">
                  Frames stop early: the recorder ran {tapeLength(missing - 1, 1)} longer than the frames it stored.
                </p>
              ) : null}
            </article>
          );
        })}
      </div>

      <div className="mt-8 overflow-hidden rounded-card border border-border bg-surface">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold">Pools on the newest tape{poolTape === null ? '' : `: ${poolTape.name}`}</h2>
          <p className="mt-0.5 text-xs text-muted">In USD, at the tape&apos;s last recorded second. Each address links to the pool's page on GeckoTerminal.</p>
        </div>
        <p className="border-b border-border px-5 py-2 text-xs text-muted sm:hidden">Swipe the table sideways for liquidity, volume and fees.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse whitespace-nowrap text-left text-sm">
            <caption className="sr-only">Pools on the newest tape</caption>
            <thead className="bg-surface-2 text-xs text-muted">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-medium">Pool</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">Price</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">Liquidity</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">1h volume</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">24h volume</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">Fee</th>
                <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {view.pools.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-sm text-muted">
                    No pools recorded yet.
                  </td>
                </tr>
              ) : null}
              {view.pools.map((pool) => {
                const status = poolStatus(poolTape?.status ?? null, pool.stale_ticks, poolTape?.tick_seconds ?? 1);
                return (
                  <tr key={pool.pool} className="border-t border-border">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <PairLogo
                          poolAddress={pool.pool}
                          baseSymbol={pool.base_symbol}
                          quoteSymbol={pool.quote_symbol}
                          logos={poolLogos[pool.pool]}
                          size={28}
                        />
                        <div>
                          {pairLabel(pool) === null ? null : (
                            <div className="font-medium text-text">
                              {pairLabel(pool)}
                              {pool.dex === null ? null : <span className="ml-1.5 text-xs font-normal text-muted">{dexLabel(pool.dex)}</span>}
                            </div>
                          )}
                          <a href={poolPage(pool.pool)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-muted hover:text-text hover:underline" title={pool.pool}>
                            {shortId(pool.pool)}
                            <ArrowUpRight aria-hidden="true" className="h-3 w-3 text-muted" />
                            <span className="sr-only">(opens GeckoTerminal)</span>
                          </a>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-right nums">${pool.price_usd}</td>
                    <td className="px-5 py-3 text-right nums">{formatUsdText(pool.liquidity_usd)}</td>
                    <td className="px-5 py-3 text-right nums">{formatUsdText(pool.volume_1h_usd)}</td>
                    <td className="px-5 py-3 text-right nums">{formatUsdText(pool.volume_24h_usd)}</td>
                    <td className="px-5 py-3 text-right nums">{pool.fee_bps} bps</td>
                    <td className="px-5 py-3">
                      {status.kind === 'ended' ? (
                        <Badge>Tape ended</Badge>
                      ) : status.kind === 'stale' ? (
                        <Badge tone="warn">Not updated for {status.seconds}s</Badge>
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

      <div className="mt-8 flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>
          {view.mode === 'current' ? 'These rows come from' : 'The snapshot was copied from'}{' '}
          <code className="font-mono">/api/v1/tapes</code> and <code className="font-mono">/api/v1/pools</code>. Market data by CoinGecko.
        </span>
        <Link to="/docs" className="inline-flex items-center gap-1 text-accent-text hover:underline">
          Read the guide <ArrowRight aria-hidden="true" className="h-3 w-3" />
        </Link>
      </div>
    </Page>
  );
}
