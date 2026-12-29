import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { VenueMark } from '@/components/ui/VenueMark';
import { Texture } from './Texture';

const VENUES = [
  { name: 'Garuda', mark: 'garuda', status: 'Paper now', text: 'A prop firm on Phoenix perps: crypto, stocks, metals and currencies. Cognis stops inside its limits.', to: '/app/start?venue=garuda', link: 'Start on paper' },
  { name: 'Pump.fun', mark: 'pumpfun', status: 'Paper now', text: 'New Solana tokens by your own filters. LetsBonk, LaunchLab, Meteora, Bags, Moonshot and Jupiter Studio too, on paper.', to: '/app/start?venue=pumpfun', link: 'Set your filters' },
  { name: 'Phoenix', mark: 'phoenix', status: 'Paper now', text: 'The perps exchange itself, with no challenge to pass and no target. Your guardrails, its live prices.', to: '/app/start?venue=phoenix', link: 'Start on paper' },
  { name: 'Next', mark: null, status: 'In development', text: 'Epicentral options, Hyperliquid, Drift and Jupiter Perps, Orca and Kamino LP markets, Base and BNB Chain. HyroTrader, Breakout and FTMO are on the list too.', to: null, link: null },
  { name: 'Predictions', mark: null, status: 'Coming soon', text: 'Prediction markets: Polymarket and Kalshi. The same loop for what happens next, tested before it trades.', to: null, link: null },
] as const;

export function Venues(props: { promo?: ReactNode }) {
  return (
    <section className="inset ink" aria-labelledby="venues-title">
      <Texture seed={4} cell={9} className="par inset-x-0 -top-[15%] h-[130%] w-full text-white/8" />
      <div className="container-page relative py-20 sm:py-32">
        <h2 id="venues-title" className="max-w-xl text-large leading-7 text-muted">
          One loop for every market where an edge might live.
        </h2>
        {props.promo}
        <ul className="m-0 mt-8 list-none p-0">
          {VENUES.map((v) => (
            <li key={v.name} className="grid items-end gap-x-10 gap-y-3 border-t border-border py-8 lg:grid-cols-[1.5fr_1fr]">
              <h3 className={`venue-name display flex items-center gap-5 ${v.to === null ? 'text-text-2' : ''}`}>
                {v.mark === null ? null : <VenueMark venue={v.mark} size={56} />}
                {v.name}
              </h3>
              <div className="rise">
                <p className={v.to === null ? 'text-muted' : 'font-medium text-accent-text'}>{v.status}</p>
                <p className="mt-1 max-w-md text-lead leading-6 text-muted">{v.text}</p>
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
