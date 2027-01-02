import { Check, Lock } from 'lucide-react';
import { Link } from '@/components/link';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { buttonClass } from '@/components/ui/Button';
import { NOT_YET, STAGES } from '@/data/roadmap';
import { cn } from '@/lib/cn';

export function RoadmapPage() {
  usePageTitle('Roadmap');
  return (
    <Page>
      <header className="max-w-3xl">
        <h1 className="display text-display">Earn each step, then take the next</h1>
        <p className="mt-5 text-large leading-7 text-muted">Proof first, then live trading, then agents that run it for you. Each stage opens when its gate is met.</p>
      </header>

      <ol className="m-0 mt-14 list-none p-0">
        {STAGES.map((s, i) => {
          const open = i === 0;
          return (
            <li key={s.id} id={s.id} className="relative grid scroll-mt-24 gap-x-12 gap-y-5 pb-14 pl-10 last:pb-0 sm:pl-14 lg:grid-cols-[260px_1fr]">
              {i === STAGES.length - 1 ? null : <span aria-hidden="true" className={cn('absolute bottom-0 left-3 top-0 w-0.5 sm:left-4', open ? 'bg-accent' : 'bg-border')} />}
              <span aria-hidden="true" className={cn('absolute left-0 top-0 grid h-6 w-6 place-items-center rounded-full sm:h-8 sm:w-8', open ? 'bg-accent text-accent-ink' : 'border border-border bg-surface text-muted')}>
                {open ? <Check className="h-4 w-4" /> : <Lock className="h-3.5 w-3.5" />}
              </span>
              <div>
                <h2 className="text-title font-semibold tracking-tight">
                  <span className={cn('block text-lead font-medium tracking-normal', open ? 'text-accent-text' : 'text-muted')}>{s.when}</span>
                  {s.title}
                </h2>
                <p className="mt-2 text-lead leading-6 text-muted">{s.about}</p>
              </div>
              <div className="overflow-hidden rounded-card border border-border bg-surface">
                <ul className="m-0 grid list-none gap-x-8 gap-y-3 p-5 text-lead leading-6 sm:grid-cols-2 sm:p-6">
                  {s.items.map((t) => (
                    <li key={t} className="border-l-2 border-border pl-3">
                      {t}
                    </li>
                  ))}
                </ul>
                <p className="border-t border-border bg-surface-2 px-5 py-3.5 text-lead leading-6 sm:px-6">
                  <span className="text-muted">Gate to the next stage: </span>
                  <strong className="font-medium">{s.gate}</strong>
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      <section aria-labelledby="honest-title" className="mt-20 max-w-3xl">
        <h2 id="honest-title" className="text-title font-semibold tracking-tight">
          Where things stand
        </h2>
        <ul className="mt-5 list-disc space-y-2 pl-5 text-large leading-7 text-muted">
          {NOT_YET.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/paper" className={buttonClass('primary', 'lg')}>
            Read the lite paper
          </Link>
          <Link to="/app/playbooks" className={buttonClass('secondary', 'lg')}>
            Test a strategy
          </Link>
        </div>
      </section>
    </Page>
  );
}
