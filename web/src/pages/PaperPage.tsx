import { ArrowRight, Download } from 'lucide-react';
import { Link } from '@/components/link';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { PaperBlock, StatusMark } from '@/components/paper';
import { buttonClass } from '@/components/ui/Button';
import { PAPER_DATE, PAPER_PDF, SECTIONS } from '@/data/paper';
import { NOT_YET } from '@/data/roadmap';

export function PaperPage() {
  usePageTitle('Lite paper');
  return (
    <Page>
      <header className="max-w-3xl">
        <h1 className="display text-display">Where trading agents prove themselves</h1>
        <p className="mt-5 text-large leading-7 text-muted">
          The Cognis lite paper, {PAPER_DATE}. Cognis runs today on live market prices. Each part is marked with where it stands.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={PAPER_PDF} download className={buttonClass('primary', 'lg')}>
            Download the PDF
            <Download aria-hidden="true" className="h-4 w-4" />
          </a>
          <Link to="/roadmap" className={buttonClass('secondary', 'lg')}>
            See the roadmap
          </Link>
        </div>
        <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-small text-muted">
          <li>
            <StatusMark status="now" /> you can use it
          </li>
          <li>
            <StatusMark status="off" /> written, not switched on
          </li>
          <li>
            <StatusMark status="next" /> on the roadmap
          </li>
        </ul>
      </header>

      <div className="mt-14 grid gap-10 lg:grid-cols-[200px_minmax(0,760px)] lg:gap-16">
        <nav aria-label="Lite paper sections" className="flex gap-2 overflow-x-auto pb-1 text-sm lg:sticky lg:top-24 lg:block lg:self-start lg:space-y-1 lg:overflow-visible">
          {[...SECTIONS, { id: 'not-yet', nav: 'Not true yet' }].map((s) => (
            <a key={s.id} href={`#${s.id}`} className="shrink-0 rounded-button border border-border px-3 py-1.5 text-muted hover:bg-surface hover:text-text lg:block lg:border-0 lg:px-2">
              {s.nav}
            </a>
          ))}
        </nav>
        <div className="min-w-0 space-y-20">
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="scroll-mt-24">
              <h2 id={`${s.id}-title`} className="text-title font-semibold tracking-tight text-balance">
                {s.title}
              </h2>
              <p className="mt-4 text-large leading-7">{s.lead}</p>
              {s.blocks.map((b, i) => (
                <PaperBlock key={`${s.id}-${String(i)}`} block={b} />
              ))}
            </section>
          ))}
          <section id="not-yet" aria-labelledby="not-yet-title" className="scroll-mt-24">
            <h2 id="not-yet-title" className="text-title font-semibold tracking-tight">
              What is not true yet
            </h2>
            <PaperBlock block={{ kind: 'list', items: NOT_YET }} />
            <p className="mt-8 text-small leading-6 text-muted">
              On luck and many tests: Bailey and López de Prado,{' '}
              <a href="https://papers.ssrn.com/abstract=2460551" target="_blank" rel="noreferrer" className="underline hover:text-text">
                The Deflated Sharpe Ratio
              </a>
              , 2014. On sizing: Kelly, A New Interpretation of Information Rate, 1956. Nothing here is investment advice or an offer. Trading carries risk, and you can lose what you put in.
            </p>
            <Link to="/roadmap" className={buttonClass('secondary', 'md', 'mt-8')}>
              See what comes next
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </section>
        </div>
      </div>
    </Page>
  );
}
