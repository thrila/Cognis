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
import { DEMO_EQUITY, DEMO_TICKS, RUG_START_TICK } from '@/data/demo';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { formatUsd } from '@/lib/format';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);

const GREEN = '#AEF244';
const RED = '#FF453A';
const MUTED = '#A1A1A6';
const GRID = 'rgba(255, 255, 255, 0.06)';

const rugBand: Plugin<'line'> = {
  id: 'rugBand',
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    const x = scales['x'];
    if (chartArea === undefined || x === undefined) return;
    const start = x.getPixelForValue(RUG_START_TICK);
    ctx.save();
    ctx.fillStyle = 'rgba(255, 69, 58, 0.07)';
    ctx.fillRect(start, chartArea.top, chartArea.right - start, chartArea.bottom - chartArea.top);
    ctx.restore();
  },
};

const usd = (value: number): string => `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;

const rows = DEMO_EQUITY.filter((point) => point.tick % 12 === 0 || point.tick === DEMO_TICKS - 1);

export function EquityChart() {
  const reduced = useReducedMotion();

  const data = useMemo(
    () => ({
      labels: DEMO_EQUITY.map((point) => point.tick),
      datasets: [
        {
          label: 'Calm tape',
          data: DEMO_EQUITY.map((point) => point.calm),
          borderColor: GREEN,
          backgroundColor: 'rgba(174, 242, 68, 0.06)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 3,
          pointHoverBackgroundColor: GREEN,
          tension: 0.22,
          fill: 'origin' as const,
        },
        {
          label: 'Rug injected',
          data: DEMO_EQUITY.map((point) => point.rug),
          borderColor: RED,
          backgroundColor: 'rgba(255, 69, 58, 0.06)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 3,
          pointHoverBackgroundColor: RED,
          tension: 0.22,
          fill: false,
        },
      ],
    }),
    [],
  );

  const options = useMemo<ChartOptions<'line'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: reduced ? false : { duration: 500 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1b1b1e',
          borderColor: '#2c2c2e',
          borderWidth: 1,
          titleColor: '#f5f5f7',
          bodyColor: '#a1a1a6',
          padding: 10,
          displayColors: true,
          callbacks: {
            title: (items) => {
              const first = items[0];
              return first === undefined ? '' : `tick ${String(first.label)}`;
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
            maxTicksLimit: 7,
            font: { family: 'Inter', size: 11 },
            callback: (value) => `t+${String(value)}`,
          },
        },
        y: {
          grid: { color: GRID },
          border: { display: false },
          ticks: {
            color: MUTED,
            maxTicksLimit: 5,
            font: { family: 'Inter', size: 11 },
            callback: (value) => usd(Number(value)),
          },
        },
      },
    }),
    [reduced],
  );

  return (
    <ChartFrame
      title="Same strategy. Two worlds."
      description="A $10,000 start, 120 one-second ticks, and one injected rug at tick 72. The calm line and the shocked line use the same fills and fees."
      summary="Simulated 120-second replay. The strategy finishes at +8.4% on the calm tape and −61.5% when the rug drains the pool at tick 72. Stress score rises from 12 to 78."
      footnote="Illustrative series generated from a fixed fixture; not live market data and not realized P&L."
      chart={
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-muted" aria-hidden="true">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-accent" /> Calm tape
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-loss" /> Rug injected
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-loss opacity-30" /> Injection at t+72
            </span>
          </div>
          <div className="h-[280px] sm:h-[340px]" aria-hidden="true">
            <Line data={data} options={options} plugins={[rugBand]} />
          </div>
        </div>
      }
      table={
        <table className="w-full border-collapse text-left text-xs nums">
          <caption className="sr-only">Simulated equity by tick for the calm and rug tapes</caption>
          <thead className="sticky top-0 bg-surface-2 text-muted">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Tick</th>
              <th scope="col" className="px-4 py-2 font-medium">Calm tape</th>
              <th scope="col" className="px-4 py-2 font-medium">Rug injected</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((point) => (
              <tr key={point.tick} className="border-t border-border">
                <td className="px-4 py-2 text-muted">{point.tick}</td>
                <td className="px-4 py-2 text-text">{formatUsd(BigInt(Math.round(point.calm)) * 1_000_000n, 6, 0)}</td>
                <td className="px-4 py-2 text-text">{formatUsd(BigInt(Math.round(point.rug)) * 1_000_000n, 6, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
