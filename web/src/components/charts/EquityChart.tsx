import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  type ChartOptions,
  type Plugin,
} from 'chart.js';
import { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { DEMO_SCENARIOS, DEMO_TICKS, type DemoScenario } from '@/data/demo';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { formatUsd } from '@/lib/format';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);

const GREEN = '#AEF244';
const RED = '#FF453A';
const CYAN = '#64D2FF';
const MUTED = '#A1A1A6';
const GRID = 'rgba(255, 255, 255, 0.06)';

const usd = (value: number): string => `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;

export interface EquityChartProps {
  readonly scenario?: DemoScenario;
}

export function EquityChart({ scenario = DEMO_SCENARIOS[0] }: EquityChartProps) {
  const reduced = useReducedMotion();
  const active = scenario ?? DEMO_SCENARIOS[0];
  const points = active?.series ?? [];
  const shockStart = active?.shockStart ?? 190;
  const shockEnd = active?.shockEnd ?? DEMO_TICKS - 1;
  const bandColor = active?.bandRgba ?? 'rgba(255, 69, 58, 0.09)';
  const label = active?.label ?? 'Rug pull';

  const shockBand = useMemo<Plugin<'line'>>(
    () => ({
      id: `shockBand-${active?.id ?? 'default'}`,
      beforeDatasetsDraw(chart) {
        const { ctx, chartArea, scales } = chart;
        const x = scales['x'];
        if (chartArea === undefined || x === undefined) return;
        const start = x.getPixelForValue(shockStart);
        const end = x.getPixelForValue(shockEnd);
        ctx.save();
        ctx.fillStyle = bandColor;
        ctx.fillRect(start, chartArea.top, Math.max(4, end - start), chartArea.bottom - chartArea.top);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(start, chartArea.top);
        ctx.lineTo(start, chartArea.bottom);
        ctx.stroke();
        ctx.restore();
      },
    }),
    [active?.id, bandColor, shockEnd, shockStart],
  );

  const data = useMemo(
    () => ({
      labels: points.map((point) => point.tick),
      datasets: [
        {
          label: 'Calm tape (baseline)',
          data: points.map((point) => point.calm),
          borderColor: GREEN,
          backgroundColor: 'rgba(174, 242, 68, 0.06)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 3,
          pointHoverBackgroundColor: GREEN,
          tension: 0.2,
          fill: 'origin' as const,
        },
        {
          label: `v2 hardened (${label})`,
          data: points.map((point) => point.hardened),
          borderColor: CYAN,
          backgroundColor: 'rgba(100, 210, 255, 0.04)',
          borderWidth: 2,
          borderDash: [5, 3],
          pointRadius: 0,
          pointHoverRadius: 3,
          pointHoverBackgroundColor: CYAN,
          tension: 0.2,
          fill: false,
        },
        {
          label: `v1 naive (${label})`,
          data: points.map((point) => point.naive),
          borderColor: RED,
          backgroundColor: 'rgba(255, 69, 58, 0.06)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 3,
          pointHoverBackgroundColor: RED,
          tension: 0.2,
          fill: false,
        },
      ],
    }),
    [label, points],
  );

  const options = useMemo<ChartOptions<'line'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: reduced ? false : { duration: 280 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#141416',
          borderColor: '#2c2c2e',
          borderWidth: 1,
          titleColor: '#f5f5f7',
          bodyColor: '#a1a1a6',
          padding: 12,
          displayColors: true,
          callbacks: {
            title: (items) => {
              const first = items[0];
              if (first === undefined) return '';
              const tick = Number(first.label);
              const inShock = tick >= shockStart && tick <= shockEnd;
              return `tick t+${String(tick)}s${inShock ? ` · ${label} active` : ''}`;
            },
            label: (item) => `${item.dataset.label ?? ''}: ${item.parsed.y === null ? '—' : usd(item.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: GRID },
          ticks: {
            color: MUTED,
            maxTicksLimit: 9,
            font: { family: 'JetBrains Mono Variable, monospace', size: 11 },
            callback: (value) => `t+${String(value)}s`,
          },
        },
        y: {
          grid: { color: GRID },
          border: { display: false },
          ticks: {
            color: MUTED,
            maxTicksLimit: 6,
            font: { family: 'JetBrains Mono Variable, monospace', size: 11 },
            callback: (value) => usd(Number(value)),
          },
        },
      },
    }),
    [label, reduced, shockEnd, shockStart],
  );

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
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-accent" /> Calm baseline
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-shock-stale" /> v2 hardened
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-loss" /> v1 naive
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-border" style={{ background: bandColor }} /> {label} window
              </span>
            </div>
            <span className="font-mono text-[11px] text-muted">{active?.reportHash}</span>
          </div>
          <div className="h-[300px] sm:h-[360px]" aria-hidden="true">
            <Line key={active?.id ?? 'default'} data={data} options={options} plugins={[shockBand]} />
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
