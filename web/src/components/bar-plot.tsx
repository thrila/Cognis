import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { BarController, BarElement, CategoryScale, Chart, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip, type Plugin } from "chart.js";
import { stairs, type Column } from "../domain/results.js";
import { onThemeChange, token } from "../platform/theme.js";

// Bars and areas, on Chart.js: a scale you can read on the right and days along the foot. What was made is solid
// and goes up; what was lost is striped and goes down, so colour never carries it alone.

Chart.register(BarController, BarElement, CategoryScale, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip);

/** Too many to tell apart: the bars stand side by side. */
const CROWD = 140;
/** The app's one stripe (.meter in styles/controls.css), as a fill. */
function striped(g: CanvasRenderingContext2D, colour: string): CanvasPattern | string {
  const tile = document.createElement("canvas");
  const scale = window.devicePixelRatio;
  tile.width = tile.height = Math.round(8 * scale);
  const t = tile.getContext("2d");
  if (t === null) return colour;
  t.scale(tile.width / 8, tile.height / 8);
  t.globalAlpha = 0.45;
  t.fillStyle = colour;
  t.fillRect(0, 0, 8, 8);
  t.globalAlpha = 1;
  t.strokeStyle = colour;
  t.lineWidth = 2.8;
  for (const x of [-8, 0, 8]) {
    t.beginPath();
    t.moveTo(x - 2, 10);
    t.lineTo(x + 10, -2);
    t.stroke();
  }
  const made = g.createPattern(tile, "repeat");
  made?.setTransform(new DOMMatrix().scale(1 / scale));
  return made ?? colour;
}
/** The line everything is measured from. */
const base: Plugin = {
  id: "base",
  afterDatasetsDraw(chart) {
    const y = chart.scales["y"];
    if (y === undefined || chart.getDatasetMeta(0).type !== "bar") return;
    chart.ctx.fillStyle = token("--text-2");
    chart.ctx.fillRect(chart.chartArea.left, Math.round(y.getPixelForValue(0)), chart.chartArea.width, 1);
  },
};
/** A line down through what is pointed at. */
const cross: Plugin = {
  id: "cross",
  beforeDatasetsDraw(chart) {
    const on = chart.getActiveElements()[0];
    if (on === undefined) return;
    const { ctx, chartArea: a } = chart;
    ctx.fillStyle = token("--border");
    ctx.fillRect(Math.round(on.element.x), a.top, 1, a.height);
  },
};

export interface BarPlotProps {
  readonly title: string;
  /** Kept the same between renders until it changes: a new one draws the chart again. */
  readonly columns: readonly Column[];
  readonly value: (v: number) => string;
  /** On the scale, where there is less room. */
  readonly mark?: (v: number) => string;
  readonly name: (i: number) => string;
  /** Along the foot, when the name is too long for it. */
  readonly tick?: (i: number) => string;
  /** Said when nothing is pointed at. */
  readonly rest: string;
  /** Each bar stands on the one before it, so the last ends at the whole. */
  readonly stacked?: boolean;
  /** Joined into one shape, for a value there is one of at every moment. */
  readonly area?: boolean;
  readonly height?: number;
}

export default function BarPlot(props: BarPlotProps): ReactNode {
  const { columns, area = false, stacked = false } = props;
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const chart = useRef<Chart | null>(null);
  const drawn = useRef(false);
  const words = useRef(props);
  words.current = props;
  const [at, setAt] = useState<number | null>(null);
  const [theme, setTheme] = useState(0);
  const id = useId();
  useEffect(() => onThemeChange(() => setTheme((n) => n + 1)), []);

  useEffect(() => {
    const el = canvas.current;
    if (el === null) return undefined;
    const [gain, loss, quiet, grid] = [token("--gain"), token("--loss"), token("--text-2"), token("--border")];
    const face = { family: token("--font-sans"), size: 11 };
    const still = drawn.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    drawn.current = true;
    const values = columns.map((c) => c.value);
    const g = el.getContext("2d");
    const lost = g === null ? loss : striped(g, loss);
    const colour = columns.map((c) => (c.value < 0 ? lost : gain));
    const made = new Chart(el, {
      type: area ? "line" : "bar",
      data: {
        labels: columns.map((_, i) => words.current.name(i)),
        datasets: [
          area
            ? { data: values, borderColor: loss, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: token("--text"), fill: { target: "origin", below: `color-mix(in srgb, ${loss} 30%, transparent)`, above: "transparent" } }
            : { data: stacked ? stairs(columns).map((s): [number, number] => [s.from, s.to]) : values, backgroundColor: colour, hoverBackgroundColor: token("--text"), categoryPercentage: 1, barPercentage: columns.length > CROWD ? 1 : stacked ? 0.86 : 0.7, maxBarThickness: stacked ? 64 : 30, minBarLength: 2, borderRadius: 2, borderSkipped: false },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        // Each bar comes a moment after the one before it, all within a second.
        animation: still ? false : { duration: 520, easing: "easeOutQuart", delay: (x) => (x.type === "data" && x.mode === "default" ? (x.dataIndex * 420) / Math.max(1, columns.length) : 0) },
        interaction: { mode: "index", intersect: false },
        onHover: (_e, on) => setAt(on[0]?.index ?? null),
        scales: {
          x: { border: { display: false }, grid: { display: false }, ticks: { color: quiet, font: face, maxRotation: 0, autoSkip: true, autoSkipPadding: 28, maxTicksLimit: 5, callback: (v) => (words.current.tick ?? words.current.name)(Number(v)) } },
          // An area hangs from its best, so nothing is ever above it.
          y: { position: "right", grace: "6%", ...(area ? { max: 0 } : {}), border: { display: false }, grid: { color: grid, drawTicks: false }, ticks: { color: quiet, font: face, padding: 8, maxTicksLimit: 5, callback: (v) => (words.current.mark ?? words.current.value)(Number(v)) } },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false,
            backgroundColor: token("--text"),
            titleColor: token("--bg"),
            bodyColor: token("--bg"),
            titleFont: { ...face, weight: "normal" },
            bodyFont: { ...face, size: 13, weight: "bold" },
            cornerRadius: 4,
            padding: 8,
            caretSize: 0,
            callbacks: { label: (x) => words.current.value(columns[x.dataIndex]?.value ?? 0) },
          },
        },
      },
      plugins: [cross, base],
    });
    chart.current = made;
    return () => {
      chart.current = null;
      made.destroy();
    };
  }, [columns, area, stacked, theme]);

  const n = columns.length;
  if (n === 0) return null;
  const point = (i: number | null): void => {
    setAt(i);
    const c = chart.current;
    if (c === null) return;
    const on = i === null ? [] : [{ datasetIndex: 0, index: i }];
    c.setActiveElements(on);
    c.tooltip?.setActiveElements(on, { x: 0, y: 0 });
    c.update("none");
  };
  const key = (e: KeyboardEvent): void => {
    const to = { ArrowLeft: (at ?? n) - 1, ArrowRight: (at ?? -1) + 1, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    point(Math.min(n - 1, Math.max(0, to)));
  };
  const picked = at === null ? undefined : columns[at];
  const said = picked === undefined || at === null ? props.rest : `${props.name(at)}: ${props.value(picked.value)}`;
  return (
    <figure className="bar-plot" aria-labelledby={id}>
      <figcaption>
        <span id={id} className="bar-plot-title">
          {props.title}
        </span>
        <span className="num text-text-2" aria-live="polite">
          {said}
        </span>
      </figcaption>
      <div className="bar-plot-in" style={{ height: props.height ?? 190 }} role="img" tabIndex={0} aria-label={`${props.title}. ${said}. Arrow keys read each one.`} onKeyDown={key} onBlur={() => point(null)} onPointerLeave={() => point(null)}>
        <canvas ref={canvas} aria-hidden="true" />
      </div>
    </figure>
  );
}
