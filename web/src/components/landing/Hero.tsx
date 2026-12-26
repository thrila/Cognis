import { ArrowRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Landscape, type Place } from '@/components/landscape';
import { buttonClass } from '@/components/ui/Button';
import { MAP_FROM, MAP_OWN, MAP_RETURNS, MAP_STOPS, MAP_TAKES, MAP_TO, MAP_TRADES } from '@/data/map-run';

// The front page's landscape is real: every dot is one backtest from Cognis's own engine.

const day = (at: number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const won = MAP_RETURNS.flat().filter((v) => v > 0).length;

export function Hero() {
  const places = useMemo(
    () =>
      MAP_STOPS.flatMap((stop, r) =>
        MAP_TAKES.map((take, c): Place => ({ stop, take, value: MAP_RETURNS[r]?.[c] ?? 0, trades: MAP_TRADES[r]?.[c] ?? 0, own: stop === MAP_OWN.stop && take === MAP_OWN.take })),
      ),
    [],
  );
  return (
    <section className="front" aria-labelledby="hero-title">
      <div className="front-words container-page">
        <h1 id="hero-title" className="front-title">
          Trade the one
          <br />
          that holds up
        </h1>
        <p className="mt-6 max-w-md text-large leading-7 text-muted">Write your rules. We test every version, then trade the best one on paper before it touches your money.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/app/playbooks/new" className={buttonClass('primary', 'lg')}>
            Build a strategy
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <Link to="/#how" className={buttonClass('secondary', 'lg')}>
            See how it works
          </Link>
        </div>
      </div>
      <div className="front-land">
        <Landscape places={places} height={620} mine="As written" label="Returns of 144 versions of one starter strategy, by stop and target" />
        <p className="container-page mt-4 text-center text-body leading-6 text-balance text-muted">
          <b className="font-medium text-text">
            144 versions of one strategy. {won} made money. None beat luck, so none would trade.
          </b>{' '}
          Our own ETH starter, {day(MAP_FROM)} to {day(MAP_TO)}, on Garuda&rsquo;s hourly prices. Simulated.
        </p>
      </div>
    </section>
  );
}
