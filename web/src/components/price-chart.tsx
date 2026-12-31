import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, HistogramSeries, LineSeries, LineStyle, type SeriesMarker, TickMarkType, type Time, type UTCTimestamp } from "lightweight-charts";
import type { DayLevels } from "../api/schemas.js";
import { dayRows } from "../domain/day-levels.js";
import { dayLayer } from "./day-layer.js";
import { axisTime, barTime, legsOf, pctText, placeMarks, priceText, tipAt, type Bar, type TradeMark } from "../domain/prices.js";
import { onThemeChange, token } from "../platform/theme.js";
import { cx } from "./ui.js";

// Prices with trades on them, on TradingView Lightweight Charts. The same drawing serves the
// app and the card in agent chat. Loaded through price-chart-lazy.tsx in the app.

export interface PriceLevel {
  readonly name: string;
  readonly value: number;
  readonly tone: "accent" | "loss" | "gain";
}
export interface PriceChartProps {
  readonly title: string;
  readonly source: string;
  readonly summary: string;
  readonly bars: readonly Bar[];
  readonly marks?: readonly TradeMark[];
  readonly levels?: readonly PriceLevel[];
  readonly height?: number;
  /** Lines over the prices, one value a bar, null where there is none. */
  readonly lines?: readonly { readonly label: string; readonly values: readonly (number | null)[] }[];
  /** Bars to dot, by time, and what the dots mean. */
  readonly spots?: readonly number[];
  readonly spotName?: string;
  /** Spans to shade, such as the events of a scenario. */
  readonly zones?: readonly { readonly from: number; readonly to: number; readonly text: string }[];
  /** "line" draws the close alone, for equity and recorded pools. */
  readonly look?: "candles" | "line";
  /** Open on the newest bars when there are too many to show. */
  readonly latest?: boolean;
  readonly format?: (v: number) => string;
  /** One line on what to look for. */
  readonly about?: string;
  /** The day's VWAP, bands, profile and what the day before ended with. */
  readonly day?: DayLevels | undefined;
  /** Bars someone circled, by time. */
  readonly circled?: readonly number[];
  /** Called with the time of a bar that is clicked. */
  readonly pick?: (time: number) => void;
}
const LINE = ["--series-1", "--series-2", "--warn", "--accent-text"] as const;

const TONE = { accent: "--accent-text", loss: "--loss", gain: "--gain" } as const;

function isTimestamp(n: number): n is UTCTimestamp {
  return Number.isInteger(n) && n >= 0;
}
const NONE: readonly never[] = [];
/** More trades than this are a tangle, and each is a series of its own. */
const MOST_LEGS = 60;

export default function PriceChart(props: PriceChartProps): ReactNode {
  const { bars } = props;
  const marks = props.marks ?? NONE;
  const levels = props.levels ?? NONE;
  const lines = props.lines ?? NONE;
  const spots = props.spots ?? NONE;
  const zones = props.zones ?? NONE;
  const circled = props.circled ?? NONE;
  const day = props.day ?? null;
  const { pick, spotName } = props;
  const line = props.look === "line";
  const latest = props.latest === true;
  const format = props.format ?? priceText;
  const [over, setOver] = useState<{ at: number; x: number; right: boolean } | null>(null);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [table, setTable] = useState(false);
  const [theme, setTheme] = useState(0);
  const id = useId();
  // Where the reader left the view, kept while the same bars are drawn again (a circle, a new price, the theme).
  const left = useRef<{ readonly of: string; readonly count: number; readonly from: number; readonly to: number } | null>(null);
  const drawn = `${props.title} ${String(bars[0]?.[0])} ${String((bars[1]?.[0] ?? 0) - (bars[0]?.[0] ?? 0))}`;
  useEffect(() => onThemeChange(() => setTheme((n) => n + 1)), []);

  const byTime = useMemo(() => new Map(bars.map((b, i) => [b[0], i])), [bars]);
  const deals = useMemo(() => placeMarks(bars, marks), [bars, marks]);

  useEffect(() => {
    if (el === null || table) return;
    const border = token("--border");
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: token("--text-2"), fontSize: 11, fontFamily: token("--font-sans") },
      grid: { vertLines: { visible: false }, horzLines: { color: border, style: LineStyle.SparseDotted } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.12 } },
      timeScale: { borderColor: border,  timeVisible: true, secondsVisible: false, rightOffset: 3, tickMarkFormatter: (t: Time, kind: TickMarkType) => (typeof t === "number" ? axisTime(t * 1_000, kind <= TickMarkType.DayOfMonth) : null) },
      localization: { timeFormatter: (t: Time) => (typeof t === "number" ? barTime(t * 1_000) : "") },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: token("--text-2"), labelBackgroundColor: token("--surface-2") }, horzLine: { color: token("--text-2"), labelBackgroundColor: token("--surface-2") } },
      // The page scrolls past the chart: the wheel moves the page, a drag moves the chart.
      handleScroll: { mouseWheel: false, vertTouchDrag: false, horzTouchDrag: true, pressedMouseMove: true },
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
    });
    // A bar that rose is lime and one that fell is grey: told apart by brightness, not only by hue. Red is kept
    // for money lost. The close glows faintly underneath, so the shape reads before the bars do.
    const up = token("--bar-up");
    const down = token("--bar-down");
    const priceFormat = { type: "custom", formatter: format, minMove: 0.00000001 } as const;
    if (zones.length > 0) {
      const shade = chart.addSeries(HistogramSeries, { priceScaleId: "zones", lastValueVisible: false, priceLineVisible: false, color: token("--zone"), autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }) });
      chart.priceScale("zones").applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
      shade.setData(
        bars.flatMap(([ms]) => {
          const time = ms / 1_000;
          return isTimestamp(time) && zones.some((z) => ms >= z.from && ms < z.to) ? [{ time, value: 1 }] : [];
        }),
      );
    }
    const glow = { topColor: token("--glow"), bottomColor: "transparent", priceLineVisible: false, priceFormat } as const;
    if (!line) {
      const under = chart.addSeries(AreaSeries, { ...glow, lineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      under.setData(
        bars.flatMap(([ms, , , , close]) => {
          const time = ms / 1_000;
          return isTimestamp(time) ? [{ time, value: close }] : [];
        }),
      );
    }
    const series = line
      ? chart.addSeries(AreaSeries, { ...glow, lineColor: token("--accent-line"), lineWidth: 2 })
      : chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down, priceLineColor: token("--accent-line"), priceFormat });
    series.setData(
      bars.flatMap(([ms, open, high, low, close]) => {
        const time = ms / 1_000;
        return isTimestamp(time) ? [line ? { time, value: close } : { time, open, high, low, close }] : [];
      }),
    );
    if (day !== null || circled.length > 0) series.attachPrimitive(dayLayer(bars, day, circled));
    const width = el.clientWidth;
    chart.subscribeCrosshairMove((e) => {
      const at = typeof e.time === "number" && e.point !== undefined ? byTime.get(e.time * 1_000) : undefined;
      setOver(at === undefined || e.point === undefined ? null : { at, x: e.point.x, right: e.point.x > width / 2 });
    });
    for (const [n, l] of lines.entries()) {
      const drawn = chart.addSeries(LineSeries, { color: token(LINE[n % LINE.length] ?? "--text-2"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat });
      drawn.setData(
        bars.flatMap(([ms], i) => {
          const [time, value] = [ms / 1_000, l.values[i] ?? null];
          return isTimestamp(time) && value !== null ? [{ time, value }] : [];
        }),
      );
    }
    if (pick !== undefined)
      chart.subscribeClick((e) => {
        if (typeof e.time === "number") pick(e.time * 1_000);
      });
    const placed = deals;
    // Each trade is a line from where it opened to where it closed: up or down, short or long, at a glance.
    const legs = legsOf(bars, deals);
    for (const l of legs.length > MOST_LEGS ? [] : legs) {
      const [a, b] = [l.from[0] / 1_000, l.to[0] / 1_000];
      if (!isTimestamp(a) || !isTimestamp(b)) continue;
      chart.addSeries(LineSeries, { color: token(l.good ? "--text" : "--loss"), lineWidth: 3, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat }).setData([{ time: a, value: l.from[1] }, { time: b, value: l.to[1] }]);
    }
    const dots = spots.flatMap((ms): SeriesMarker<Time>[] => {
      const time = ms / 1_000;
      return isTimestamp(time) ? [{ time, position: "belowBar", shape: "circle", color: token("--series-1"), size: 0.6 }] : [];
    });
    const arrows = placed.flatMap(({ time, mark }): SeriesMarker<Time>[] => {
        const at = time / 1_000;
        if (!isTimestamp(at)) return [];
        // An arrow points the way the order went: a long goes in up and comes out down.
        const buy = (mark.side === "long") === (mark.kind === "in");
        const color = token(mark.kind === "in" || mark.good === true ? "--text" : "--loss");
        return [{ time: at, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color, text: placed.length > 24 ? "" : mark.text }];
      });
    // The chart wants its marks in order of time.
    createSeriesMarkers(series, [...arrows, ...dots].sort((a, b) => Number(a.time) - Number(b.time)));
    for (const l of levels) series.createPriceLine({ price: l.value, color: token(TONE[l.tone]), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: l.name });
    // Too many bars to tell apart: a chart being followed opens on the newest, the rest a drag away.
    const fits = Math.floor(el.clientWidth / 4);
    const kept = left.current;
    if (kept !== null && kept.of === drawn) {
      // A view that reached the newest bar follows it.
      const more = kept.to >= kept.count - 1 ? bars.length - kept.count : 0;
      chart.timeScale().setVisibleLogicalRange({ from: kept.from + more, to: kept.to + more });
    } else if (latest && bars.length > fits) chart.timeScale().setVisibleLogicalRange({ from: bars.length - fits, to: bars.length + 2 });
    else chart.timeScale().fitContent();
    return () => {
      const now = chart.timeScale().getVisibleLogicalRange();
      left.current = now === null ? null : { of: drawn, count: bars.length, from: now.from, to: now.to };
      chart.remove();
    };
  }, [el, table, bars, marks, levels, lines, spots, pick, theme, zones, line, latest, format, byTime, day, circled, drawn]);

  const every = Math.max(1, Math.ceil(bars.length / 60));
  const [first, last] = [bars[0], bars.at(-1)];
  const moved = first === undefined || last === undefined || first[1] === 0 ? null : (last[4] / first[1] - 1) * 100;
  const tip = over === null ? null : tipAt(bars, over.at, { lines: day === null ? lines : [...lines, ...dayRows(day)], deals, spots, zones, line, format, ...(spotName === undefined ? {} : { spotName }) });
  const sides = new Set(marks.map((m) => m.kind));
  return (
    <figure aria-labelledby={`${id}-t`} aria-describedby={`${id}-s`}>
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${id}-t`} className="text-lead font-semibold">
            {props.title}
            {last === undefined ? null : <span className="ml-3 font-normal num">{format(last[4])}</span>}
            {moved === null ? null : <span className={cx("ml-2 text-note font-normal num", moved >= 0 ? "text-gain" : "text-loss")}>{pctText(moved)}</span>}
          </h3>
          {props.about === undefined ? null : <p className="text-note text-text-2">{props.about}</p>}
        </div>
        <button type="button" className="btn btn-ghost btn-sm shrink-0 text-text-2" aria-expanded={table} onClick={() => setTable((v) => !v)}>
          {table ? "Show chart" : "Show numbers"}
        </button>
      </div>
      <p id={`${id}-s`} className="sr-only">
        {props.summary}
      </p>
      {table || (day === null && lines.length + marks.length + spots.length + zones.length === 0) ? null : (
        <ul className="chart-key" aria-label="What the marks mean">
          {lines.map((l, n) => (
            <li key={l.label}>
              <i aria-hidden className="line" style={{ background: `var(${LINE[n % LINE.length] ?? "--text-2"})` }} />
              {l.label}
            </li>
          ))}
          {day === null ? null : (
            <>
              <li>
                <i aria-hidden className="line" style={{ background: "var(--text)" }} />
                Day VWAP, 1σ and 2σ
              </li>
              <li>
                <i aria-hidden className="line" style={{ background: "var(--loss)" }} />
                Last day's POC
              </li>
              <li>
                <i aria-hidden className="line dashed" />
                Last day's value area
              </li>
              {day.days.some((d) => d.rows !== undefined) ? (
                <li>
                  <i aria-hidden className="zone" style={{ background: "color-mix(in srgb, var(--text-2) 40%, transparent)" }} />
                  Time at each price, known {day.days.at(-1)?.done === false ? "once a day ends; today so far" : "once a day ends"}
                </li>
              ) : null}
            </>
          )}
          {spots.length === 0 ? null : (
            <li>
              <i aria-hidden className="dot" style={{ background: "var(--series-1)" }} />
              {spotName ?? "Signal"}
            </li>
          )}
          {sides.has("in") ? (
            <li>
              <i aria-hidden className="dot" style={{ background: "var(--text)" }} />
              Trade opened
            </li>
          ) : null}
          {sides.has("out") ? (
            <li>
              <i aria-hidden className="line" style={{ background: "var(--text)" }} />
              Won
              <i aria-hidden className="line ml-2" style={{ background: "var(--loss)" }} />
              Lost
            </li>
          ) : null}
          {zones.length === 0 ? null : (
            <li>
              <i aria-hidden className="zone" />
              {[...new Set(zones.map((z) => z.text))].join(", ")}
            </li>
          )}
        </ul>
      )}
      <div hidden={table} className="relative mt-2" aria-hidden="true">
        <div ref={setEl} style={{ height: props.height ?? 320 }} />
        {tip === null || over === null ? null : (
          <div className="chart-tip num" style={over.right ? { left: 8 } : { right: 72 }}>
            <strong>{tip.time}</strong>
            <dl>
              {tip.rows.map(([k, v, good]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd className={good === undefined ? undefined : good ? "text-gain" : "text-loss"}>{v}</dd>
                </div>
              ))}
            </dl>
            {tip.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        )}
      </div>
      {table ? (
        <div className="mt-2 overflow-auto" style={{ height: props.height ?? 320 }}>
          <table className="w-full text-right text-small">
            <thead className="sticky top-0 bg-bg text-text-2">
              <tr>
                {["Time", "Open", "High", "Low", "Close"].map((h, i) => (
                  <th key={h} scope="col" className={cx("py-1 font-medium", i === 0 && "text-left")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bars
                .filter((_, i) => i % every === 0 || i === bars.length - 1)
                .map((b) => (
                  <tr key={b[0]} className="border-t border-border num">
                    <td className="py-1 text-left">{new Date(b[0]).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                    {b.slice(1).map((v, i) => (
                      <td key={i} className="py-1">
                        {format(v)}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <figcaption className="mt-1 text-small leading-4 text-text-2">{props.source}</figcaption>
    </figure>
  );
}
