import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { BarController, BarElement, CategoryScale, Chart, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip, type Plugin } from "chart.js";
import type { Column } from "../domain/results.js";
import { onThemeChange, token } from "../platform/theme.js";

// Bars and areas, on Chart.js: a scale you can read on the right, days along the foot, and each bar
// built of cells. The cells are cut out of a bar drawn to its exact value, so they never round it.
// Up from the line is a gain and down is a loss, so colour never carries it alone.

Chart.register(BarController, BarElement, CategoryScale, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip);

const CELL = 5;
/** Too many to cut: the bars are hardly wider than the cuts. */
const MOST_CUT = 140;
const cells: Plugin = {
  id: "cells",
  afterDatasetsDraw(chart) {
    const bars = chart.getDatasetMeta(0);
    const y = chart.scales["y"];
    if (bars.type !== "bar" || y === undefined || bars.data.length > MOST_CUT) return;
    const zero = y.getPixelForValue(0);
    const { ctx, chartArea: a } = chart;
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    for (const b of bars.data) {
      const { x, y: end, width } = b.getProps(["x", "y", "width"], false);
      if (typeof width !== "number") continue;
      const way = end < zero ? -1 : 1;
      for (let at = zero + way * CELL; way * (end - at) > 0; at += way * CELL) ctx.fillRect(x - width / 2 - 1, at, width + 2, 1.25);
    }
    ctx.restore();
    // The line everything is measured from, over the cuts.
    ctx.fillStyle = token("--text-2");
    ctx.fillRect(a.left, Math.round(zero), a.width, 1);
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
  /** Joined into one shape, for a value there is one of at every moment. */
  readonly area?: boolean;
  readonly height?: number;
}

export default function BarPlot(props: BarPlotProps): ReactNode {
  const { columns, area = false } = props;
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
    const face = { family: token("--font-mono"), size: 11 };
    const still = drawn.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    drawn.current = true;
    const values = columns.map((c) => c.value);
    const colour = columns.map((c) => (c.value < 0 ? loss : gain));
    const made = new Chart(el, {
      type: area ? "line" : "bar",
      data: {
        labels: columns.map((_, i) => words.current.name(i)),
        datasets: [
          area
            ? { data: values, borderColor: loss, borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: token("--text"), fill: { target: "origin", below: `color-mix(in srgb, ${loss} 30%, transparent)`, above: "transparent" } }
            : { data: values, backgroundColor: colour, hoverBackgroundColor: token("--text"), categoryPercentage: 1, barPercentage: columns.length > MOST_CUT ? 1 : 0.76, maxBarThickness: 26, minBarLength: 1 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: still ? false : { duration: 500, easing: "easeOutQuart" },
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
      plugins: [cross, cells],
    });
    chart.current = made;
    return () => {
      chart.current = null;
      made.destroy();
    };
  }, [columns, area, theme]);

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
        <span id={id} className="font-semibold">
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
