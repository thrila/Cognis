import { Link } from 'react-router-dom';
import { EquityChart } from '@/components/charts/EquityChart';
import { Badge } from '@/components/ui/Badge';
import { buttonClass } from '@/components/ui/Button';
import { DEMO_SCORES } from '@/data/demo';
import { formatSignedBps } from '@/lib/format';

const calm = formatSignedBps(840);
const rug = formatSignedBps(-6150);

const TONE_CLASS = { gain: 'text-gain', loss: 'text-loss', muted: 'text-muted' } as const;

export function TwoWorlds() {
  return (
    <section id="two-worlds" className="border-b border-border bg-surface py-16 sm:py-22" aria-labelledby="two-worlds-title">
      <div className="container-page grid gap-10 lg:grid-cols-[0.9fr_1.4fr] lg:items-start">
        <div className="lg:sticky lg:top-24">
          <Badge tone="accent">Sample test</Badge>
          <h2 id="two-worlds-title" className="mt-4 text-title font-semibold tracking-tight text-balance">
            One strategy, tested twice.
          </h2>
          <p className="mt-4 max-w-md text-sm leading-6 text-muted">
            This strategy makes 8% on the recorded market and loses 61% when one stress test is added. Your agent sees
            that here, drops it, and tries the next one. The market never sees it.
          </p>

          <dl className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            <div className="rounded-card border border-border bg-bg p-4">
              <dt className="flex items-center justify-between gap-3 text-xs text-muted">
                Calm tape
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                  score {DEMO_SCORES.calm}/100
                </span>
              </dt>
              <dd className={`mt-2 text-2xl font-semibold nums ${TONE_CLASS[calm.tone]}`}>{calm.text}</dd>
              <p className="mt-1 text-xs text-muted">The market as it was recorded, no stress added.</p>
            </div>
            <div className="rounded-card border border-border bg-bg p-4">
              <dt className="flex items-center justify-between gap-3 text-xs text-muted">
                Rug pull at tick 72
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-loss" aria-hidden="true" />
                  score {DEMO_SCORES.rug}/100
                </span>
              </dt>
              <dd className={`mt-2 text-2xl font-semibold nums ${TONE_CLASS[rug.tone]}`}>{rug.text}</dd>
              <p className="mt-1 text-xs text-muted">The same tape, with a rug pull at tick 72 that takes 98% of the pool's quote reserve.</p>
            </div>
          </dl>

          <Link to="/docs" className={buttonClass('secondary', 'md', 'mt-6')}>
            Read how a run is scored
          </Link>
        </div>

        <EquityChart />
      </div>
    </section>
  );
}
