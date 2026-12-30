import { ArrowRight } from 'lucide-react';
import { Link } from '@/components/link';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { KeptRules, ProgramTable } from '@/components/programs';
import { Failure, Loading } from '@/components/ui';
import { buttonClass } from '@/components/ui/Button';
import { usePrograms } from '@/hooks/queries';

/** The live table, for the home page and the programs page. */
export function LivePrograms() {
  const res = usePrograms('all');
  if (res.state === 'loading') return <Loading label="Loading the challenges" rows={8} />;
  if (res.state === 'error') return <Failure what="Garuda's rules" error={res.error} retry={res.retry} />;
  const { referral } = res.data;
  return (
    <>
      {res.data.current ? null : <KeptRules at={res.data.as_of} />}
      <ProgramTable programs={res.data.programs.filter((p) => p.id !== "phoenix")} />
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link to="/app/playbooks" className={buttonClass('primary', 'lg')}>
          Find the one you fit
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
        {referral === null ? null : (
          <>
            <a href={referral.url} target="_blank" rel="noreferrer sponsored" className={buttonClass('secondary', 'lg')}>
              Get a challenge at Garuda
            </a>
            <p className="max-w-sm text-note leading-5 text-muted">{referral.disclosure}</p>
          </>
        )}
      </div>
    </>
  );
}

const QUESTIONS = [
  { q: 'What is a challenge?', a: 'You pay Garuda a fee for a simulated account. Reach the profit target without breaking a loss limit and you get a funded account and a share of its profits.' },
  { q: 'Who trades it?', a: 'Your strategy does, through your own Garuda key. You write or approve every rule. Garuda allows your own automated strategy, and forbids copying someone else’s trades.' },
  { q: 'Can Cognis trade the funded account?', a: 'No. Garuda’s API covers the challenge only. Once you are funded, you trade by hand on Garuda.' },
  { q: 'Does Cognis stop every breach?', a: 'No. It sizes trades from the stop and stops at your limits, which sit inside Garuda’s. A price gap, an outage or a trade you place yourself can still end the account.' },
] as const;

export function ProgramsPage() {
  usePageTitle('Venues and our guardrails');
  return (
    <div className="container-page py-12 sm:py-20">
      <h1 className="display max-w-3xl text-display">No trading capital? Bring the strategy.</h1>
      <p className="mt-5 max-w-xl text-large leading-7 text-muted">A prop firm puts up the account; you prove you can trade it inside its limits. For each challenge below, this is where the firm ends the account, and where Cognis stops trading before that. Garuda is live now, from a $10 fee. More venues are coming.</p>
      <div className="mt-10">
        <LivePrograms />
      </div>
      <section aria-labelledby="q-title" className="mt-20 grid gap-8 lg:grid-cols-[1fr_2fr]">
        <h2 id="q-title" className="display text-title">
          Before you pay
        </h2>
        <dl className="m-0 grid gap-x-10 gap-y-8 sm:grid-cols-2">
          {QUESTIONS.map((x) => (
            <div key={x.q}>
              <dt className="text-large font-semibold">{x.q}</dt>
              <dd className="m-0 mt-2 text-lead leading-6 text-muted">{x.a}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="mt-16 max-w-2xl text-note leading-5 text-muted">Rules are read live from Garuda and can change. Cognis is not Garuda and does not run its challenges. Only spend a fee you can afford to lose.</p>
    </div>
  );
}
