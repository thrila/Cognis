import { ArrowRight } from 'lucide-react';
import { Link } from '@/components/link';

const FIRMS = [
  { name: 'Garuda', status: 'Live', text: 'Challenges on Phoenix perps, from a $10 fee. Your strategy trades it through your own key.' },
  { name: 'HyroTrader', status: 'Coming soon', text: 'Crypto challenges.' },
  { name: 'Breakout', status: 'Coming soon', text: 'Crypto challenges.' },
  { name: 'FTMO', status: 'Coming soon', text: 'FX, indexes and metals.' },
] as const;

/** For someone with a strategy and no account to trade it: the firms Cognis fits it to. */
export function Firms() {
  return (
    <section className="py-20 sm:py-32" aria-labelledby="firms-title">
      <div className="container-page grid gap-x-16 gap-y-12 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <h2 id="firms-title" className="rise display text-display">
            No trading capital? Bring the strategy.
          </h2>
          <p className="mt-5 max-w-md text-large leading-7 text-muted">
            A prop firm puts up the account and you prove you can trade it inside its limits. Cognis is the tooling in between: it tests your strategy, sizes it, matches it to a challenge and runs it, whoever owns the account.
          </p>
          <p className="mt-4 max-w-md text-lead leading-6 text-muted">Prove it on Cognis for free, then pay one challenge fee with a strategy that already fits the rules.</p>
          <Link to="/app/venues" className="mt-6 inline-flex min-h-11 items-center gap-2 font-medium text-accent-text">
            Connect or open an account
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
        <div>
          <ul className="m-0 list-none border-t border-border p-0">
            {FIRMS.map((f) => (
              <li key={f.name} className="grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 border-b border-border py-5">
                <h3 className={`display text-figure leading-8 ${f.status === 'Live' ? '' : 'text-muted'}`}>{f.name}</h3>
                <span className={f.status === 'Live' ? 'rounded-button bg-accent px-3 py-1 text-note font-medium text-accent-ink' : 'text-note text-muted'}>{f.status}</span>
                <p className="col-span-2 text-lead leading-6 text-muted">{f.text}</p>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-note leading-5 text-muted">Cognis earns a commission when you join Garuda through it. It has no agreement with the other firms and is still checking what each one allows to trade by itself.</p>
        </div>
      </div>
    </section>
  );
}
