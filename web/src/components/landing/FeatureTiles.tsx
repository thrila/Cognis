import { ArrowUpRight, Bell, Check, Droplets, Fingerprint, Terminal, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SectionHeading } from '@/components/layout/Page';
import { Badge } from '@/components/ui/Badge';
import { PairLogo, usePoolLogos } from '@/components/ui/TokenLogo';
import { SNAPSHOT_POOLS } from '@/data/tape-snapshot';
import { dexLabel, pairLabel } from '@/domain/tapes';
import { formatUsdText } from '@/lib/format';

const AGENT_TRACE = [
  { tool: 'validate_strategy', status: 'ok', detail: 'schema valid · 0 warnings' },
  { tool: 'start_run', status: 'warn', detail: 'rug_storm → stress 22/100 · -61.8%' },
  { tool: 'create_strategy', status: 'ok', detail: 'strat_mom@2 · max_slippage 180 bps' },
  { tool: 'compare_runs', status: 'gain', detail: 'v2 holds +3.1% · stress 86/100' },
] as const;

const SHOCK_SPECS = [
  { name: 'Rug pull', impact: '−98% quote reserve', color: 'var(--shock-rug)' },
  { name: 'Liquidity drain', impact: '−76% depth ramp', color: 'var(--shock-drain)' },
  { name: 'Price wick', impact: '−38% flash spike', color: 'var(--shock-wick)' },
  { name: 'Fake volume', impact: '8× wash burst', color: 'var(--shock-volume)' },
  { name: 'Stale feed', impact: '45s frozen bars', color: 'var(--shock-stale)' },
] as const;

export function FeatureTiles() {
  const poolLogos = usePoolLogos(SNAPSHOT_POOLS.map((p) => p.pool));

  return (
    <section id="product" className="border-b border-border py-16 sm:py-22" aria-labelledby="product-title">
      <div className="container-page">
        <SectionHeading eyebrow="Architecture" title="Built for agents to test, verify, and iterate — not guess">
          <p id="product-title">
            Real CoinGecko Solana pool tapes, shadow AMM execution, five injectable failure modes, and cryptographic
            replay proofs in one Worker.
          </p>
        </SectionHeading>

        <div className="mt-10 grid gap-4 lg:grid-cols-12">
          {/* Tile 1: Wide MCP Agent Console Preview */}
          <article className="flex flex-col justify-between rounded-card border border-border bg-surface p-6 lg:col-span-7">
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-accent-text">
                  <Terminal aria-hidden="true" className="h-4 w-4" />
                  33 MCP &amp; HTTP tools
                </span>
                <Badge tone="neutral">Streamable HTTP · /mcp</Badge>
              </div>
              <h3 className="mt-3 text-headline font-semibold tracking-tight">
                Native agent loop with actionable error fixes
              </h3>
              <p className="mt-2 text-sm leading-6 text-muted">
                Claude, Cursor, ElizaOS, or any MCP client calls the exact same validated tool surface as{' '}
                <code className="font-mono text-text">/api/v1</code>. Every validation error returns the JSON path,
                stable code, and exact fix so agents self-correct without human babysitting.
              </p>
            </div>

            <div className="mt-5 overflow-hidden rounded-[10px] border border-border bg-bg font-mono text-xs">
              <div className="flex items-center justify-between border-b border-border bg-surface-2 px-3.5 py-2 text-[11px] text-muted">
                <span>agent session · strat_mom</span>
                <span className="text-accent-text">quota: 486 / 500</span>
              </div>
              <ul className="divide-y divide-border">
                {AGENT_TRACE.map((row) => (
                  <li key={row.tool} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                    <span className="text-text">→ {row.tool}</span>
                    <span
                      className={
                        row.status === 'warn'
                          ? 'text-loss'
                          : row.status === 'gain'
                            ? 'text-accent-text'
                            : 'text-muted'
                      }
                    >
                      {row.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <Link to="/docs#mcp" className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
              Explore all 33 tools
              <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </article>

          {/* Tile 2: Recorded CoinGecko Long-Tail Pools */}
          <article className="flex flex-col justify-between rounded-card border border-border bg-surface p-6 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-accent-text">
                  <Droplets aria-hidden="true" className="h-4 w-4" />
                  CoinGecko Tape Recorder
                </span>
                <span className="font-mono text-[11px] text-muted">8,928 ticks</span>
              </div>
              <h3 className="mt-3 text-headline font-semibold tracking-tight">
                Real long-tail Solana pools, gaps included
              </h3>
              <p className="mt-2 text-sm leading-6 text-muted">
                1-second bars with reserve anchors and explicit gap markers. Hiding quiet seconds or upstream gaps
                makes bad strategies look good.
              </p>
            </div>

            <div className="mt-5 space-y-2">
              {SNAPSHOT_POOLS.map((pool) => (
                <div
                  key={pool.pool}
                  className="flex items-center justify-between gap-3 rounded-[10px] border border-border bg-bg px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <PairLogo
                      poolAddress={pool.pool}
                      baseSymbol={pool.base_symbol}
                      quoteSymbol={pool.quote_symbol}
                      logos={poolLogos[pool.pool]}
                      size={24}
                    />
                    <div>
                      <div className="text-xs font-semibold text-text">{pairLabel(pool)}</div>
                      <div className="text-[11px] text-muted">{pool.dex === null ? 'Solana' : dexLabel(pool.dex)}</div>
                    </div>
                  </div>
                  <div className="text-right font-mono text-xs nums">
                    <div className="text-text">{formatUsdText(pool.liquidity_usd)}</div>
                    <div className="text-[11px] text-muted">vol {formatUsdText(pool.volume_24h_usd)}</div>
                  </div>
                </div>
              ))}
            </div>

            <Link to="/tapes" className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
              Inspect recorded tapes
              <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </article>

          {/* Tile 3: Five Stress Tests + Shadow AMM */}
          <article className="flex flex-col justify-between rounded-card border border-border bg-surface p-6 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-accent-text">
                  <Zap aria-hidden="true" className="h-4 w-4" />
                  Shadow Solana AMM
                </span>
                <span className="font-mono text-[11px] text-muted">5 shocks</span>
              </div>
              <h3 className="mt-3 text-headline font-semibold tracking-tight">
                PumpSwap fees, slippage &amp; five shock primitives
              </h3>
              <p className="mt-2 text-sm leading-6 text-muted">
                Every fill runs through constant-product pool maths with lamport base fees, PumpSwap tiered fees,
                optional sandwich haircuts, and shocks triggered by tick or first entry.
              </p>
            </div>

            <ul className="mt-5 space-y-2">
              {SHOCK_SPECS.map((shock) => (
                <li
                  key={shock.name}
                  className="flex items-center justify-between gap-3 rounded-[10px] border border-border bg-bg px-3.5 py-2 text-xs"
                >
                  <span className="inline-flex items-center gap-2 font-medium text-text">
                    <span className="h-2 w-2 rounded-full" style={{ background: shock.color }} aria-hidden="true" />
                    {shock.name}
                  </span>
                  <span className="font-mono text-[11px] text-muted nums">{shock.impact}</span>
                </li>
              ))}
            </ul>

            <Link to="/docs#shocks" className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
              See shock mechanics
              <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </article>

          {/* Tile 4: Wide Deterministic Proofs, Holdout Studies & Live Watches */}
          <article className="flex flex-col justify-between rounded-card border border-border bg-surface p-6 lg:col-span-7">
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-accent-text">
                  <Fingerprint aria-hidden="true" className="h-4 w-4" />
                  Verification &amp; live monitoring
                </span>
                <Badge tone="gain">Deterministic</Badge>
              </div>
              <h3 className="mt-3 text-headline font-semibold tracking-tight">
                Reproducible report hashes, hidden holdouts &amp; live watches
              </h3>
              <p className="mt-2 text-sm leading-6 text-muted">
                Same strategy version, tape, scenario, and seed always produce the exact same SHA-256 hash. Lock test
                tapes behind pre-registered Studies so agents cannot overfit, then attach live tick watches.
              </p>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-[10px] border border-border bg-bg p-4">
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted">Pre-registered Study</div>
                <div className="mt-1.5 text-sm font-semibold text-text">4 train · 2 hidden holdouts</div>
                <p className="mt-1.5 text-xs leading-5 text-muted">
                  Holdout schedules stay sealed until the final test run closes — zero peeking.
                </p>
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-accent-text">
                  <Check aria-hidden="true" className="h-3 w-3" />
                  sha256:9f4a81d2…c81e
                </div>
              </div>

              <div className="rounded-[10px] border border-border bg-bg p-4">
                <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted">
                  <Bell aria-hidden="true" className="h-3.5 w-3.5 text-accent-text" />
                  Live forward tests &amp; watches
                </div>
                <div className="mt-1.5 text-sm font-semibold text-text">Real-time tick alerts</div>
                <p className="mt-1.5 text-xs leading-5 text-muted">
                  Forward-test on actively recording tapes and receive signed alerts when conditions fire.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-mono text-muted">
                  <span className="rounded-md border border-border bg-surface px-2 py-0.5 text-text">SSE Inbox</span>
                  <span className="rounded-md border border-border bg-surface px-2 py-0.5 text-text">Telegram</span>
                  <span className="rounded-md border border-border bg-surface px-2 py-0.5 text-text">HMAC Webhook</span>
                </div>
              </div>
            </div>

            <Link to="/docs#how-runs-work" className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
              Read the replay &amp; study spec
              <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </article>
        </div>
      </div>
    </section>
  );
}
