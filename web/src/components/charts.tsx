import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  AreaSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { tickClock } from "../domain/format.js";
import { SHOCK_COLOR, SHOCK_LABEL, type ShockKind } from "../domain/runs.js";
import { onThemeChange, token } from "../platform/theme.js";

// Charts on TradingView Lightweight Charts (docs/ui-spec.md "Timeline chart"). Time is the
// tape's tick: tick n is drawn at n seconds, and the axes print it as a clock offset. Every
// chart has a caption naming its data source, a text summary for screen readers and a table
// view of the same numbers (ui-spec "Accessibility").

export interface Band {
  readonly kind: ShockKind;
  readonly from: number;
  readonly to: number;
}

export interface Line {
  readonly name: string;
  /** A CSS token such as "--series-1", read at draw time so it follows the theme. */
  readonly color: string;
  readonly points: readonly { readonly tick: number; readonly value: number }[];
}

export interface Mark {
  readonly tick: number;
  readonly side: "buy" | "sell";
  readonly text: string;
}

/** A tick is a whole number of seconds: exactly what the chart's UTCTimestamp is. */
function isTimestamp(n: number): n is UTCTimestamp {
  return Number.isInteger(n) && n >= 0;
}

const timeOf = (t: Time): number => (typeof t === "number" ? t : 0);

function chartOptions(): NonNullable<Parameters<typeof createChart>[1]> {
  const text2 = token("--text-2");
  const border = token("--border");
  return {
    autoSize: true,
    layout: { background: { type: ColorType.Solid, color: token("--surface") }, textColor: text2, fontSize: 11, fontFamily: token("--font-mono") || getComputedStyle(document.body).fontFamily },
    grid: { vertLines: { visible: false }, horzLines: { color: border } },
    rightPriceScale: { borderColor: border },
    timeScale: { borderColor: border, tickMarkFormatter: (t: Time) => tickClock(timeOf(t)), fixLeftEdge: true, fixRightEdge: true },
    localization: { timeFormatter: (t: Time) => `tick ${String(timeOf(t))} · ${tickClock(timeOf(t))}` },
    crosshair: { mode: CrosshairMode.Magnet },
    // The page scrolls past charts: the wheel and touch-drag move the page, not the chart.
    handleScroll: { mouseWheel: false, vertTouchDrag: false, horzTouchDrag: false, pressedMouseMove: true },
    handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
  };
}

const alpha = (hex: string, a: string): string => `${hex}${a}`;

/** One chart: lines, optional shock bands and fill markers, shown up to `cursor`. */
function useChart(el: HTMLDivElement | null, lines: readonly Line[], bands: readonly Band[], marks: readonly Mark[], cursor: number | null, priceFormat: (v: number) => string): void {
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const bandRef = useRef<ISeriesApi<"Area"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => onThemeChange(() => setThemeTick((n) => n + 1)), []);

  // Build the chart once per element and line count; data updates below.
  useEffect(() => {
    if (el === null) return;
    const chart = createChart(el, chartOptions());
    chartRef.current = chart;
    // Shock bands: a solid area from the floor to the ceiling of a hidden 0..1 scale, broken
    // (whitespace) outside the windows, coloured per point by shock kind.
    bandRef.current = chart.addSeries(AreaSeries, {
      priceScaleId: "bands",
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
      lineWidth: 1,
      lineColor: "transparent",
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }),
    });
    chart.priceScale("bands").applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
    seriesRef.current = lines.map((l) =>
      chart.addSeries(LineSeries, { color: token(l.color), lineWidth: 2, title: lines.length > 1 ? l.name : "", priceFormat: { type: "custom", formatter: priceFormat }, lastValueVisible: true }),
    );
    const first = seriesRef.current[0];
    markersRef.current = first === undefined ? null : createSeriesMarkers(first, []);
    return () => {
      markersRef.current = null;
      chart.remove();
      chartRef.current = null;
      seriesRef.current = [];
      bandRef.current = null;
    };
    // Rebuilt only when the element or the number of lines changes; data updates below.
  }, [el, lines.length]);

  useEffect(() => {
    chartRef.current?.applyOptions(chartOptions());
    for (const [i, s] of seriesRef.current.entries()) s.applyOptions({ color: token(lines[i]?.color ?? "--accent") });
  }, [themeTick, lines]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null) return;
    const upTo = cursor ?? Number.MAX_SAFE_INTEGER;
    let lastShown = 0;
    for (const [i, s] of seriesRef.current.entries()) {
      const data = (lines[i]?.points ?? []).filter((p) => p.tick <= upTo).flatMap((p) => (isTimestamp(p.tick) ? [{ time: p.tick, value: p.value }] : []));
      s.setData(data);
      lastShown = Math.max(lastShown, data[data.length - 1]?.time ?? 0);
    }
    const markerApi = markersRef.current;
    if (markerApi !== null) {
      const markers: SeriesMarker<Time>[] = marks
        .filter((m) => m.tick <= upTo)
        .flatMap((m) =>
          isTimestamp(m.tick)
            ? [{ time: m.tick, position: m.side === "buy" ? "belowBar" : "aboveBar", shape: m.side === "buy" ? "arrowUp" : "arrowDown", color: token(m.side === "buy" ? "--gain" : "--loss"), text: m.text } as const]
            : [],
        );
      markerApi.setMarkers(markers);
    }
    // Bands cover every kept tick inside a shock window, up to the cursor.
    const ticks = [...new Set(lines.flatMap((l) => l.points.map((p) => p.tick)))].sort((a, b) => a - b).filter((t) => t <= upTo);
    const bandData = ticks.flatMap((t) => {
      const b = bands.find((x) => t >= x.from && t <= x.to);
      if (!isTimestamp(t)) return [];
      if (b === undefined) return [{ time: t }];
      const fill = alpha(SHOCK_COLOR[b.kind], "33");
      return [{ time: t, value: 1, topColor: fill, bottomColor: fill, lineColor: "transparent" }];
    });
    bandRef.current?.setData(bandData);
    if (cursor === null) chart.timeScale().fitContent();
    else if (lastShown > 0) chart.timeScale().fitContent();
    // `el` and the line count rebuild the chart above; reload its data whenever that happens too.
  }, [el, lines, bands, marks, cursor, themeTick]);
}

export function TimeChart(props: {
  title: string;
  source: string;
  summary: string;
  lines: readonly Line[];
  bands?: readonly Band[];
  marks?: readonly Mark[];
  cursor?: number | null;
  height?: number;
  format: (v: number) => string;
  tableLabel: string;
}): ReactNode {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  useChart(el, props.lines, props.bands ?? [], props.marks ?? [], props.cursor ?? null, props.format);
  const rows = props.lines[0]?.points ?? [];
  const every = Math.max(1, Math.ceil(rows.length / 60));
  return (
    <figure className="m-0 card" aria-labelledby={`${id}-t`} aria-describedby={`${id}-s`}>
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <h3 id={`${id}-t`} className="truncate text-[13px] font-semibold">
          {props.title}
        </h3>
        <button type="button" className="h-7 shrink-0 rounded-full px-2 text-[12px] text-accent-text hover:bg-accent/10" aria-expanded={table} aria-controls={`${id}-d`} onClick={() => setTable((v) => !v)}>
          {table ? "Show chart" : "Show data table"}
        </button>
      </div>
      <p id={`${id}-s`} className="sr-only">
        {props.summary}
      </p>
      <div hidden={table} ref={setEl} style={{ height: props.height ?? 180 }} className="px-1" aria-hidden="true" />
      {table ? (
        <div id={`${id}-d`} className="max-h-60 overflow-auto px-3">
          <table className="w-full text-[12px]">
            <caption className="sr-only">{props.tableLabel}</caption>
            <thead className="sticky top-0 bg-surface text-text-2">
              <tr>
                <th scope="col" className="py-1 text-left font-medium">
                  Tick
                </th>
                {props.lines.map((l) => (
                  <th key={l.name} scope="col" className="py-1 text-right font-medium">
                    {l.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((_, i) => i % every === 0 || i === rows.length - 1)
                .map((r) => (
                  <tr key={r.tick} className="border-t border-border">
                    <td className="py-1 num">
                      {r.tick} <span className="text-text-2">({tickClock(r.tick)})</span>
                    </td>
                    {props.lines.map((l) => {
                      const v = l.points.find((p) => p.tick === r.tick)?.value;
                      return (
                        <td key={l.name} className="py-1 text-right num">
                          {v === undefined ? "—" : props.format(v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <figcaption className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border px-3 py-1.5 text-[11px] leading-[14px] text-text-2">
        <span>{props.source}</span>
        {props.bands !== undefined && props.bands.length > 0 ? (
          <span className="flex flex-wrap gap-x-3">
            {props.bands.map((b, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: SHOCK_COLOR[b.kind] }} />
                {SHOCK_LABEL[b.kind]} {tickClock(b.from)}–{tickClock(b.to)}
              </span>
            ))}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
