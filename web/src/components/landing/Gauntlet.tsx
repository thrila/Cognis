import { LOOP_PRICE, LOOP_RUNS, type LoopRun } from '@/data/loop-runs';
import { pathOf, scaleFor } from '@/domain/corridor';

// The validation loop as one picture, drawn by scrolling: twelve real strategies enter on the
// left, and each lane stops where that strategy failed. Data: data/loop-runs.ts.

// Where each stage ends, in percent of the picture. The tape is five equal pieces; paper is after it.
const SIZE_END = 16;
const TEST_END = 64;
const SEAL_END = 80;

const STAGES = [
  { name: 'Size', text: 'The first bars set how much to risk per trade. Nothing is judged here.' },
  { name: 'Test, three times', text: 'Each round trades bars the sizing has never seen, with fees and slippage. Fewer than ten trades, or a loss, and it ends here.' },
  { name: 'Sealed', text: 'The last fifth of the tape is played once. You see the result, never the trades, so nobody can tune to it.' },
  { name: 'Paper', text: 'Live prices, real fee accounting, at least twelve hours. Only then can it trade.' },
] as const;

const LANE = 10;
const SPREAD = Math.max(...LOOP_RUNS.flatMap((r) => r.curve.map(Math.abs)));
const why = (r: LoopRun): string => (r.expectancy < 0 ? 'lost' : `${String(r.trades)} trades`);
const score = (v: number): string => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2)}R`;

function lanePath(run: LoopRun, row: number): string {
  const mid = row * LANE + LANE / 2;
  const x = (i: number): number => SIZE_END + (i / (run.curve.length - 1)) * (TEST_END - SIZE_END);
  return pathOf([{ x: 0, y: mid }, ...run.curve.map((v, i) => ({ x: x(i), y: mid - (v / SPREAD) * LANE * 1.15 }))]);
}

export function Gauntlet() {
  const low = Math.min(...LOOP_PRICE);
  const high = Math.max(...LOOP_PRICE);
  const s = scaleFor(0, LOOP_PRICE.length - 1, low, high);
  const price = pathOf(LOOP_PRICE.map((p, i) => ({ x: (s.x(i) * SEAL_END) / 100, y: s.y(p) })));
  const height = LOOP_RUNS.length * LANE;
  const survivors = LOOP_RUNS.filter((r) => r.passed);
  const survivor = survivors[0];
  const end = (r: LoopRun, row: number): number => row * LANE + LANE / 2 - ((r.curve.at(-1) ?? 0) / SPREAD) * LANE * 1.15;

  return (
    <section id="how" className="story" aria-labelledby="loop-title">
      <div className="story-stage">
        <div className="container-page">
          <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-3">
            <h2 id="loop-title" className="display max-w-[22ch] text-title">
              Twelve strategies went in. One came out.
            </h2>
            {survivor?.sealed == null ? null : (
              <p className="max-w-md text-[15px] leading-6 text-muted">
                {survivor.symbol} {survivor.playbook} earned {score(survivor.expectancy)} a trade over {survivor.trades} test trades and {score(survivor.sealed.expectancy)} over {survivor.sealed.trades} sealed ones. That is thin, and one in twelve can be luck. So it may risk 0.1% a trade, and paper comes next.
              </p>
            )}
          </div>

          <figure className="gauntlet" aria-label={`Twelve strategies through the loop. ${String(survivors.length)} passed.`}>
            <ol className="gauntlet-heads">
              {STAGES.map((g) => (
                <li key={g.name}>
                  <b>{g.name}</b>
                  <span>{g.text}</span>
                </li>
              ))}
            </ol>
            <div className="gauntlet-names" aria-hidden="true">
              <span className="gauntlet-price-name">SOL price</span>
              {LOOP_RUNS.map((r) => (
                <span key={r.playbook + r.symbol} data-passed={r.passed}>
                  <b>{r.symbol}</b> {r.playbook}
                </span>
              ))}
            </div>
            <div className="gauntlet-plot" aria-hidden="true">
              <div className="gauntlet-seal" />
              <div className="story-reveal">
                <svg className="gauntlet-price" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <path d={price} fill="none" stroke="var(--text-2)" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                </svg>
                <div className="gauntlet-lanes">
                  <svg viewBox={`0 0 100 ${String(height)}`} preserveAspectRatio="none">
                    {LOOP_RUNS.map((r, i) => (
                      <path key={r.playbook + r.symbol} d={lanePath(r, i)} fill="none" stroke={r.passed ? 'var(--accent-line)' : 'var(--text-2)'} strokeOpacity={r.passed ? 1 : 0.6} strokeWidth={r.passed ? 2.5 : 1.25} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    ))}
                    {LOOP_RUNS.map((r, i) =>
                      r.passed ? (
                        <g key={r.playbook + r.symbol} stroke="var(--accent-line)" strokeWidth="2.5">
                          <line x1={TEST_END} x2={SEAL_END} y1={end(r, i)} y2={end(r, i)} vectorEffect="non-scaling-stroke" />
                          <line x1={SEAL_END} x2="100" y1={end(r, i)} y2={end(r, i)} strokeDasharray="3 6" vectorEffect="non-scaling-stroke" />
                        </g>
                      ) : null,
                    )}
                  </svg>
                  {LOOP_RUNS.map((r, i) => (
                    <span key={r.playbook + r.symbol} className="gauntlet-end num" data-passed={r.passed} style={{ top: `${String(((i + 0.5) / LOOP_RUNS.length) * 100)}%` }}>
                      {score(r.expectancy)} <i>{r.passed ? 'through' : why(r)}</i>
                    </span>
                  ))}
                </div>
              </div>
              <div className="story-head" />
            </div>
          </figure>
          <p className="mt-3 text-[13px] leading-5 text-muted">
            Our own starter strategies on Garuda&rsquo;s hourly prices, 90 days to 24 December, simulated. R is the amount risked on a trade.
          </p>
        </div>
      </div>
    </section>
  );
}
