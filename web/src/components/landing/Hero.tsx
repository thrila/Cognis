import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CorridorFrame, type ToneLine } from '@/components/corridor';
import { buttonClass } from '@/components/ui/Button';
import { Scene } from './Scene';
import { CORRIDOR_FROM, CORRIDOR_RUNS, CORRIDOR_STEPS, CORRIDOR_TO } from '@/data/corridor-runs';
import { pathOf, scaleFor } from '@/domain/corridor';

// The home page's picture is real: every line is one backtest from Cognis's own engine.

const LOW = 4640;
const HIGH = 5540;
const HEIGHT = 400;
const STOP = 4775;
const LINES: readonly ToneLine[] = [
  { key: 'target', label: 'Target', value: 5500, tone: 'target' },
  { key: 'yours', label: 'We stop here', value: STOP, tone: 'yours' },
  { key: 'program', label: 'Account ends', value: 4700, tone: 'program' },
];

const PLAYBOOKS = [...new Set(CORRIDOR_RUNS.map((r) => r.playbook))];
const stopped = CORRIDOR_RUNS.filter((r) => r.equity.some((e) => e <= STOP + 1)).length;
const passed = CORRIDOR_RUNS.filter((r) => r.equity.some((e) => e >= 5500)).length;
const WORDS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const word = (n: number): string => WORDS[n] ?? String(n);
const day = (at: number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const signed = (v: number): string => `${v < 0 ? '▼ -' : '▲ +'}$${String(Math.abs(v))}`;

export function Hero() {
  const [picked, setPicked] = useState(PLAYBOOKS[0] ?? '');
  const s = scaleFor(0, CORRIDOR_STEPS, LOW, HIGH);
  const path = (equity: readonly number[]): string => pathOf(equity.map((e, i) => ({ x: s.x(i), y: s.y(e) })));
  const active = CORRIDOR_RUNS.filter((r) => r.playbook === picked);
  // Each line is named where it ended: at the stop, or at the last price.
  // Runs that stopped at about the same time share one label.
  const ends: { name: string; stopped: boolean; x: number; y: number }[] = [];
  const placed = active
    .map((r) => {
      const stop = r.equity.findIndex((e) => e <= STOP + 1);
      const i = stop === -1 ? r.equity.length - 1 : stop;
      return { name: r.symbol, stopped: stop !== -1, x: s.x(i), y: s.y(r.equity[i] ?? 5000) };
    })
    .sort((a, b) => a.x - b.x);
  for (const p of placed) {
    const last = ends.at(-1);
    if (last !== undefined && last.stopped && p.stopped && p.x - last.x < 14) last.name += `, ${p.name}`;
    else ends.push(p);
  }

  return (
    <section className="inset ink" aria-labelledby="hero-title">
      <div aria-hidden="true" className="hero-glow" />
      <Scene className="inset-x-0 top-0 h-[max(100svh,720px)] w-full" />
      <div className="hero-first container-page relative">
        <h1 id="hero-title" className="hero-title display text-[clamp(2rem,9.9vw,9.25rem)] leading-[0.86]">
          <span className="hero-line">
            <span>Prove the edge.</span>
          </span>
          <span className="hero-line">
            <span>Then trade it.</span>
          </span>
        </h1>
        <div className="hero-copy">
          <p className="max-w-lg text-large leading-7 text-text">
            Put your trading model through data it has never seen, then through live paper with real fees. Only what survives gets to trade, inside hard limits.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/app/playbooks" className={buttonClass('primary', 'lg')}>
              Test a strategy
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
            <Link to="/#how" className={buttonClass('secondary', 'lg')}>
              See the loop
            </Link>
          </div>
        </div>
      </div>

      <figure className="hero-panel container-page relative m-0 mx-auto">
        <div className="rounded-t-[22px] border border-b-0 border-border bg-bg p-4 sm:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
        <div role="group" aria-label="Strategy to highlight" className="flex flex-wrap gap-x-5 gap-y-1">
          {PLAYBOOKS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={p === picked}
              onClick={() => setPicked(p)}
              className={`min-h-11 border-b-2 text-lead transition-colors duration-(--dur-fast) ${p === picked ? 'border-accent-line font-medium text-text' : 'border-transparent text-muted hover:text-text'}`}
            >
              {p}
            </button>
          ))}
        </div>
        <p aria-live="polite" className="flex flex-wrap gap-x-5 text-body">
          {active.map((r) => (
            <span key={r.symbol}>
              {r.symbol} <span className={`num ${r.pnl < 0 ? 'text-loss' : 'text-gain'}`}>{signed(r.pnl)}</span>
            </span>
          ))}
        </p>
        </div>
        <CorridorFrame
          lines={LINES}
          low={LOW}
          high={HIGH}
          height={HEIGHT}
          overlay={ends.map((e) => (
            <span
              key={e.name}
              aria-hidden="true"
              className="absolute whitespace-nowrap rounded-mark bg-bg/85 px-1.5 text-small font-medium leading-[18px]"
              style={{ left: `${String(e.x)}%`, top: `${String(e.y)}%`, transform: e.stopped ? 'translate(4px, 6px)' : 'translate(-100%, -28px)' }}
            >
              {e.name}
            </span>
          ))}
        >
          {CORRIDOR_RUNS.filter((r) => r.playbook !== picked).map((r) => (
            <path key={`${r.playbook}${r.symbol}`} d={path(r.equity)} fill="none" stroke="var(--text-2)" strokeOpacity="0.32" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          {active.map((r) => (
            <path key={`${r.playbook}${r.symbol}`} d={path(r.equity)} fill="none" stroke="var(--accent-line)" strokeWidth="2.25" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ))}
        </CorridorFrame>
        <figcaption className="mt-5 max-w-3xl text-body leading-6 text-muted">
          <b className="font-medium text-text">
            {word(CORRIDOR_RUNS.length)} backtests, no validation. {word(passed)} reached the target. {word(stopped)} hit our stop with the account still alive.
          </b>{' '}
          These are our own starter strategies on SOL, BTC and ETH, {day(CORRIDOR_FROM)} to {day(CORRIDOR_TO)}, on a simulated $5,000 account with Garuda&rsquo;s hourly prices.
        </figcaption>
        </div>
      </figure>
    </section>
  );
}
