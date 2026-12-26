import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Texture } from './Texture';

const VENUES = [
  { name: 'Pump.fun', status: 'Paper now', text: 'Set filters for new pump.fun tokens and limits on what you can lose. It trades on paper at live quotes; after twelve hours and a profit you can sign trades from your own Solana wallet, where the server allows it.', to: '/app/venues?venue=pumpfun', link: 'Open Pump.fun' },
  { name: 'Perps', status: 'Trade now', text: 'Validate on real venue prices, then run on paper or in a prop-firm challenge, inside limits tighter than theirs.', to: '/app/playbooks', link: 'Build a strategy' },
  { name: 'Options', status: 'Coming soon', text: 'The same loop, for trades with a known worst case.', to: null, link: null },
] as const;

export function Venues() {
  return (
    <section className="inset ink" aria-labelledby="venues-title">
      <Texture seed={4} cell={9} className="par inset-x-0 -top-[15%] h-[130%] w-full text-white/8" />
      <div className="container-page relative py-20 sm:py-32">
        <h2 id="venues-title" className="max-w-xl text-[17px] leading-7 text-muted">
          One loop for every market where an edge might live.
        </h2>
        <ul className="m-0 mt-8 list-none p-0">
          {VENUES.map((v) => (
            <li key={v.name} className="grid items-end gap-x-10 gap-y-3 border-t border-border py-8 lg:grid-cols-[1.5fr_1fr]">
              <h3 className={`venue-name display ${v.to === null ? 'text-text-2' : ''}`}>
                {v.name}
              </h3>
              <div className="rise">
                <p className={v.to === null ? 'text-muted' : 'font-medium text-accent-text'}>{v.status}</p>
                <p className="mt-1 max-w-md text-[15px] leading-6 text-muted">{v.text}</p>
                {v.to === null ? null : (
                  <Link to={v.to} className="mt-2 inline-flex min-h-11 items-center gap-2 font-medium hover:text-accent-text">
                    {v.link}
                    <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
