import { ArrowRight, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EquityChart } from '@/components/charts/EquityChart';
import { Badge } from '@/components/ui/Badge';
import { buttonClass } from '@/components/ui/Button';
import { DEMO_SCENARIOS, type DemoShockId } from '@/data/demo';
import { formatSignedBps } from '@/lib/format';

const TONE_CLASS = { gain: 'text-gain', loss: 'text-loss', muted: 'text-muted' } as const;

export function TwoWorlds() {
  const [selectedId, setSelectedId] = useState<DemoShockId>('rug_pull');
  const scenario = DEMO_SCENARIOS.find((s) => s.id === selectedId) ?? DEMO_SCENARIOS[0];
  if (scenario === undefined) return null;

  const calm = formatSignedBps(scenario.calmReturnBps);
  const naive = formatSignedBps(scenario.naiveReturnBps);
  const hardened = formatSignedBps(scenario.hardenedReturnBps);
  const naiveDd = formatSignedBps(scenario.naiveMaxDdBps);
  const hardenedDd = formatSignedBps(scenario.hardenedMaxDdBps);

  return (
    <section id="two-worlds" className="border-b border-border bg-surface py-16 sm:py-22" aria-labelledby="two-worlds-title">
      <div className="container-page">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <Badge tone="accent">Interactive stress simulator · 360 ticks</Badge>
            <h2 id="two-worlds-title" className="mt-4 text-title font-semibold tracking-tight text-balance">
              One strategy, five failure modes. Watch your agent harden it.
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted">
              Switch between all five Cognis shocks below. Naive <code className="font-mono text-text">strat@1</code> looks
              profitable on a calm tape and breaks under stress; your agent reads the diagnostics, ships{' '}
              <code className="font-mono text-text">strat@2</code>, and proves it before a cent touches mainnet.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Stress shock scenario"
            className="flex flex-wrap gap-1.5 rounded-card border border-border bg-bg p-1.5"
          >
            {DEMO_SCENARIOS.map((item) => {
              const active = item.id === scenario.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedId(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-accent text-accent-ink shadow-sm'
                      : 'text-muted hover:bg-surface-2 hover:text-text'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: active ? 'var(--accent-ink)' : item.accentToken }}
                  />
                  {item.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-[0.88fr_1.42fr] lg:items-start">
          <div className="space-y-3">
            <div className="rounded-card border border-border bg-bg p-4">
              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5 font-medium text-text">
                  <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" style={{ color: scenario.accentToken }} />
                  {scenario.label} (t+{scenario.shockStart}s–t+{scenario.shockEnd}s)
                </span>
                <span className="font-mono text-[11px]">Simulated</span>
              </div>
              <p className="mt-2 text-xs leading-5 text-muted">{scenario.shockSummary}</p>
              <p className="mt-2.5 border-t border-border pt-2.5 text-xs leading-5 text-accent-text">
                {scenario.agentFix}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
              <div className="rounded-card border border-border bg-bg p-4">
                <div className="flex items-center justify-between gap-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5 font-medium text-text">
                    <XCircle aria-hidden="true" className="h-3.5 w-3.5 text-loss" />
                    strat@1 (naive) · {scenario.label}
                  </span>
                  <span className="font-mono text-loss">score {scenario.naiveScore}/100</span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-3">
                  <span className={`text-2xl font-semibold nums ${TONE_CLASS[naive.tone]}`}>{naive.text}</span>
                  <span className="text-xs text-muted nums">Calm: {calm.text}</span>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-3 text-[11px]">
                  <div>
                    <dt className="text-muted">Max DD</dt>
                    <dd className="mt-0.5 font-mono font-medium text-loss nums">{naiveDd.text}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Worst slip</dt>
                    <dd className="mt-0.5 font-mono font-medium text-text nums">{scenario.naiveSlippageBps} bps</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Refused</dt>
                    <dd className="mt-0.5 font-mono font-medium text-text nums">{scenario.naiveRefused}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-card border border-accent/40 bg-bg p-4">
                <div className="flex items-center justify-between gap-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5 font-medium text-text">
                    <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-accent-text" />
                    strat@2 (hardened) · {scenario.label}
                  </span>
                  <span className="font-mono text-accent-text">score {scenario.hardenedScore}/100</span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-3">
                  <span className={`text-2xl font-semibold nums ${TONE_CLASS[hardened.tone]}`}>{hardened.text}</span>
                  <Badge tone="gain">Promoted</Badge>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-3 text-[11px]">
                  <div>
                    <dt className="text-muted">Max DD</dt>
                    <dd className="mt-0.5 font-mono font-medium text-text nums">{hardenedDd.text}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Worst slip</dt>
                    <dd className="mt-0.5 font-mono font-medium text-text nums">{scenario.hardenedSlippageBps} bps</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Refused</dt>
                    <dd className="mt-0.5 font-mono font-medium text-accent-text nums">{scenario.hardenedRefused} guarded</dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Link to="/app/scenarios/new" className={buttonClass('primary', 'md')}>
                Open scenario builder
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
              <Link to="/docs#shocks" className={buttonClass('secondary', 'md')}>
                How runs are scored
              </Link>
            </div>
          </div>

          <EquityChart scenario={scenario} />
        </div>
      </div>
    </section>
  );
}
