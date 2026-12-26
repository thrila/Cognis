import { useMemo, useState, type PointerEvent } from 'react';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { DEMO_SCENARIOS, DEMO_TICKS, type DemoScenario } from '@/data/demo';
import { pathOf, scaleFor } from '@/domain/corridor';
import { formatUsd } from '@/lib/format';

const usd = (value: number): string => `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;

const SERIES = [
  { key: 'calm', name: 'Calm baseline', color: 'var(--accent-line)', dash: undefined },
  { key: 'hardened', name: 'v2 hardened', color: 'var(--series-1)', dash: '5 3' },
  { key: 'naive', name: 'v1 naive', color: 'var(--loss)', dash: undefined },
] as const;

export interface EquityChartProps {
  readonly scenario?: DemoScenario;
}

export function EquityChart({ scenario = DEMO_SCENARIOS[0] }: EquityChartProps) {
  const active = scenario ?? DEMO_SCENARIOS[0];
  const points = active?.series ?? [];
  const shockStart = active?.shockStart ?? 190;
  const shockEnd = active?.shockEnd ?? DEMO_TICKS - 1;
  const bandColor = active?.bandRgba ?? 'rgba(255, 69, 58, 0.09)';
  const label = active?.label ?? 'Rug pull';

  const [picked, setPicked] = useState<number | null>(null);
  const all = points.flatMap((p) => [p.calm, p.hardened, p.naive]);
  const low = Math.min(...all);
  const high = Math.max(...all);
  const pad = (high - low) * 0.06;
  const scale = scaleFor(0, DEMO_TICKS - 1, low - pad, high + pad);
  const step = [100, 250, 500, 1_000, 2_000].find((n) => (high - low) / n <= 5) ?? 5_000;
  const first = Math.ceil(low / step) * step;
  const ticks = Array.from({ length: Math.floor((high - first) / step) + 1 }, (_, i) => first + i * step);
  const at = picked === null ? null : (points[picked] ?? null);
  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) setPicked(Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (points.length - 1)));
  };

  const rows = useMemo(
    () => points.filter((point) => point.tick % 30 === 0 || point.tick === shockStart || point.tick === DEMO_TICKS - 1),
    [points, shockStart],
  );

  return (
    <ChartFrame
      title={`360-tick replay · ${label} window (t+${String(shockStart)}s–t+${String(shockEnd)}s)`}
      description={`10,000 USDC start across 360 one-second bars. Compare the calm baseline against naive v1 and agent-hardened v2 under the same ${label.toLowerCase()} shock.`}
      summary={`Simulated 360-second replay under ${label}. Naive v1 drops to stress score ${String(active?.naiveScore ?? 22)}/100, while agent-hardened v2 holds ${String(active?.hardenedScore ?? 86)}/100.`}
      footnote="Simulated 360-point illustrative replay matching Cognis report metrics; not live market data or realized P&L. Data by CoinGecko API."
      chart={
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted" aria-hidden="true">
            <div className="flex flex-wrap items-center gap-4">
              {SERIES.map((line) => (
                <span key={line.key} className="inline-flex items-center gap-1.5">
                  <svg width="18" height="4">
                    <line x1="0" x2="18" y1="2" y2="2" stroke={line.color} strokeWidth="2" strokeDasharray={line.dash} />
                  </svg>
                  {line.name}
                  {at === null ? null : <b className="num font-medium text-text">{usd(at[line.key])}</b>}
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-mark border border-border" style={{ background: bandColor }} /> {label}
              </span>
            </div>
            <span className="num">{at === null ? '' : `t+${String(at.tick)}s`}</span>
          </div>
          <div className="grid h-[300px] grid-cols-[52px_minmax(0,1fr)] sm:h-[360px]" aria-hidden="true">
            <div className="relative text-micro text-muted num">
              {ticks.map((t) => (
                <span key={t} className="absolute -translate-y-1/2" style={{ top: `${String(scale.y(t))}%` }}>
                  {usd(t)}
                </span>
              ))}
            </div>
            <div className="relative" onPointerMove={move} onPointerLeave={() => setPicked(null)}>
              <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                {ticks.map((t) => (
                  <line key={t} x1="0" x2="100" y1={scale.y(t)} y2={scale.y(t)} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
                ))}
                <rect x={scale.x(shockStart)} width={Math.max(0.6, scale.x(shockEnd) - scale.x(shockStart))} y="0" height="100" fill={bandColor} />
                {SERIES.map((line) => (
                  <path
                    key={line.key}
                    d={pathOf(points.map((p) => ({ x: scale.x(p.tick), y: scale.y(p[line.key]) })))}
                    fill="none"
                    stroke={line.color}
                    strokeWidth="2"
                    strokeDasharray={line.dash}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
              {at === null ? null : <i className="corridor-cross" style={{ left: `${String(scale.x(at.tick))}%` }} />}
            </div>
          </div>
        </div>
      }
      table={
        <table className="w-full border-collapse text-left text-xs nums">
          <caption className="sr-only">Simulated 360-tick equity for calm, v1 naive, and v2 hardened strategies</caption>
          <thead className="sticky top-0 bg-surface-2 text-muted">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Tick</th>
              <th scope="col" className="px-4 py-2 font-medium">Calm baseline</th>
              <th scope="col" className="px-4 py-2 font-medium">v1 naive</th>
              <th scope="col" className="px-4 py-2 font-medium">v2 hardened</th>
              <th scope="col" className="px-4 py-2 font-medium">Pool depth</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((point) => (
              <tr key={point.tick} className="border-t border-border">
                <td className="px-4 py-2 font-mono text-muted">t+{point.tick}s</td>
                <td className="px-4 py-2 text-text">{formatUsd(BigInt(point.calm) * 1_000_000n, 6, 0)}</td>
                <td className="px-4 py-2 text-loss">{formatUsd(BigInt(point.naive) * 1_000_000n, 6, 0)}</td>
                <td className="px-4 py-2 text-accent-text">{formatUsd(BigInt(point.hardened) * 1_000_000n, 6, 0)}</td>
                <td className="px-4 py-2 text-muted">{formatUsd(BigInt(point.liquidityUsd) * 1_000_000n, 6, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
