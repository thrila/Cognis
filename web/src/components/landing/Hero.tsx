import { ArrowRight, Play } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AgentMark } from '@/components/agent';
import { Landscape, type Place } from '@/components/landscape';
import { buttonClass } from '@/components/ui/Button';
import { AGENTS } from '@/domain/agents';
import { MAP_FROM, MAP_OWN, MAP_RETURNS, MAP_STOPS, MAP_TAKES, MAP_TO, MAP_TRADES } from '@/data/map-run';

// The front page's landscape is real: every dot is one backtest from Cognis's own engine.

const day = (at: number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const won = MAP_RETURNS.flat().filter((v) => v > 0).length;

const AXES = { along: "Profit target, %", down: "stop, %" };

export function Hero() {
  const places = useMemo(
    () =>
      MAP_STOPS.flatMap((stop, r) =>
        MAP_TAKES.map((take, c): Place => ({ down: stop, along: take, value: MAP_RETURNS[r]?.[c] ?? 0, trades: MAP_TRADES[r]?.[c] ?? 0, own: stop === MAP_OWN.stop && take === MAP_OWN.take })),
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
        <p className="mt-6 max-w-md text-large leading-7 text-muted">Tell your agent what to trade. It writes the strategy, Cognis tests every version, and only what holds up trades, on paper first.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/app/connect" className={buttonClass('primary', 'lg')}>
            Connect your agent
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <Link to="/film" className={buttonClass('secondary', 'lg')}>
            <Play aria-hidden="true" className="h-4 w-4" />
            Watch it work
          </Link>
        </div>
        <p className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-muted">
          Works with
          {AGENTS.filter((a) => a.id !== 'claude-code').map((a) => (
            <span key={a.id} className="inline-flex items-center gap-2 text-text">
              <AgentMark name={a.mark} size={22} />
              {a.id === 'other' ? 'any MCP agent' : a.name.replace(' Desktop', '').replace(' CLI', '')}
            </span>
          ))}
        </p>
      </div>
      <div className="front-land">
        <Landscape places={places} height={620} axes={AXES} name={(p) => `Stop ${String(p.down)}%, target ${String(p.along)}%`} mine="As written" label="Returns of 144 versions of one starter strategy, by stop and target" />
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
