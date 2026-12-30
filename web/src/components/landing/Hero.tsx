import { ArrowRight, Play } from 'lucide-react';
import { useMemo, useSyncExternalStore } from 'react';
import { Link } from '@/components/link';
import { AgentMark } from '@/components/agent';
import { InstallApp } from '@/components/install-app';
import { Landscape, signedPct, type Place } from '@/components/landscape';
import { Stripes } from './Stripes';
import { buttonClass } from '@/components/ui/Button';
import { AGENTS } from '@/domain/agents';
import { MAP_FROM, MAP_OWN, MAP_RETURNS, MAP_STOPS, MAP_TAKES, MAP_TO, MAP_TRADES } from '@/data/map-run';

// The front page's landscape is real: every dot is one backtest from Cognis's own engine.

const day = (at: number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const won = MAP_RETURNS.flat().filter((v) => v > 0).length;

/** What came of them: none of the versions passed the bar for luck. */
const COUNT = [
  [MAP_RETURNS.flat().length, 'versions tested'],
  [won, 'made money'],
  [0, 'beat luck'],
] as const;

/** The same tests as a ticker tape: stop, target, return. One in three, or the tape never ends. */
const TAPE = MAP_STOPS.flatMap((down, r) => MAP_TAKES.map((along, c) => ({ down, along, value: MAP_RETURNS[r]?.[c] ?? 0 }))).filter((_, i) => i % 3 === 0);

/** For what is drawn by script. What the page is laid out with is in stage.css, so it holds before any script runs. */
const WIDE = {
  is: () => window.matchMedia('(min-width: 900px)').matches,
  on: (f: () => void) => {
    const query = window.matchMedia('(min-width: 900px)');
    query.addEventListener('change', f);
    return () => query.removeEventListener('change', f);
  },
};

const AXES = { along: "Profit target, %", down: "stop, %" };

export function Hero() {
  const places = useMemo(
    () =>
      MAP_STOPS.flatMap((stop, r) =>
        MAP_TAKES.map((take, c): Place => ({ down: stop, along: take, value: MAP_RETURNS[r]?.[c] ?? 0, trades: MAP_TRADES[r]?.[c] ?? 0, own: stop === MAP_OWN.stop && take === MAP_OWN.take })),
      ),
    [],
  );
  const wide = useSyncExternalStore(WIDE.on, WIDE.is, () => false);
  return (
    <section className="front" aria-labelledby="hero-title">
      <Stripes wide={wide} />
      <div className="front-words container-page">
        <h1 id="hero-title" className="front-title">
          Break it before
          <br />
          the market does
        </h1>
        <p className="front-lead text-muted">Your agent writes the strategy. Cognis tests every version. Only survivors trade, on paper first.</p>
        <div className="front-acts">
          <Link to="/app/connect" className={buttonClass('primary', 'md')}>
            Connect your agent
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <Link to="/film" className={buttonClass('secondary', 'md')}>
            <Play aria-hidden="true" className="h-4 w-4" />
            <span>
              Watch<span className="front-wide"> it work</span>
            </span>
          </Link>
          <span className="front-wide">
            <InstallApp variant="ghost" size="md" />
          </span>
        </div>
        <div className="front-wide">
          <WorksWith />
        </div>
      </div>
      <div className="front-land">
        <Landscape places={places} height={wide ? 620 : 380} axes={AXES} name={(p) => `Stop ${String(p.down)}%, target ${String(p.along)}%`} mine="As written" label="Returns of 144 versions of one starter strategy, by stop and target" />
        <dl className="front-count container-page">
          {COUNT.map(([n, what]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd className="flaps" aria-label={String(n)}>
                {Array.from(String(n), (c, i) => (
                  <span key={i} aria-hidden="true" style={{ animationDelay: `${String(500 + i * 110)}ms` }}>
                    {c}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <p className="front-note container-page text-muted">
          Our own ETH starter, {day(MAP_FROM)} to {day(MAP_TO)}, on Garuda&rsquo;s hourly prices. Simulated.
        </p>
        <div className="front-foot container-page">
          <WorksWith />
          <InstallApp variant="ghost" size="md" />
        </div>
        <div className="tape" aria-hidden="true">
          <div>
            {[0, 1].map((k) => (
              <p key={k}>
                {TAPE.map((t) => (
                  <span key={`${String(t.down)}/${String(t.along)}`} data-won={t.value > 0 ? '' : undefined}>
                    S{t.down} T{t.along} <b>{signedPct(t.value)}</b>
                  </span>
                ))}
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** On a phone the agents are their marks alone, with the names for a screen reader. */
function WorksWith() {
  return (
    <p className="front-works text-muted">
      Works with
      {AGENTS.filter((a) => a.id !== 'claude-code').map((a) => (
        <span key={a.id} className="inline-flex items-center gap-2 text-text">
          <AgentMark name={a.mark} size={20} />
          <span className="front-agent">{a.id === 'other' ? 'any MCP agent' : a.name.replace(' Desktop', '').replace(' CLI', '')}</span>
        </span>
      ))}
    </p>
  );
}
