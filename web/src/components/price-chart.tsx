import { useEffect, useId, useState, type ReactNode } from "react";
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, LineSeries, LineStyle, type SeriesMarker, type Time, type UTCTimestamp } from "lightweight-charts";
import { placeMarks, priceText, type Bar, type TradeMark } from "../domain/prices.js";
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
  /** Bars to dot, by time. */
  readonly spots?: readonly number[];
  /** Called with the time of a bar that is clicked. */
  readonly pick?: (time: number) => void;
}
const LINE = ["--series-1", "--series-2", "--warn", "--accent-text"] as const;

const TONE = { accent: "--accent-text", loss: "--loss", gain: "--gain" } as const;

function isTimestamp(n: number): n is UTCTimestamp {
  return Number.isInteger(n) && n >= 0;
}
const NONE: readonly never[] = [];

export default function PriceChart(props: PriceChartProps): ReactNode {
  const { bars } = props;
  const marks = props.marks ?? NONE;
  const levels = props.levels ?? NONE;
  const lines = props.lines ?? NONE;
  const spots = props.spots ?? NONE;
  const { pick } = props;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [table, setTable] = useState(false);
  const [theme, setTheme] = useState(0);
  const id = useId();
  useEffect(() => onThemeChange(() => setTheme((n) => n + 1)), []);

  useEffect(() => {
    if (el === null || table) return;
    const border = token("--border");
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: token("--text-2"), fontSize: 11, fontFamily: getComputedStyle(document.body).fontFamily },
      grid: { vertLines: { visible: false }, horzLines: { color: border } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.12 } },
      timeScale: { borderColor: border, timeVisible: true, secondsVisible: false, rightOffset: 3 },
      crosshair: { mode: CrosshairMode.Normal },
      // The page scrolls past the chart: the wheel moves the page, a drag moves the chart.
      handleScroll: { mouseWheel: false, vertTouchDrag: false, horzTouchDrag: true, pressedMouseMove: true },
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
    });
    const up = token("--gain");
    const down = token("--loss");
    const series = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false, priceFormat: { type: "custom", formatter: priceText, minMove: 0.00000001 } });
    series.setData(
      bars.flatMap(([ms, open, high, low, close]) => {
        const time = ms / 1_000;
        return isTimestamp(time) ? [{ time, open, high, low, close }] : [];
      }),
    );
    for (const [n, l] of lines.entries()) {
      const drawn = chart.addSeries(LineSeries, { color: token(LINE[n % LINE.length] ?? "--text-2"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: l.label, priceFormat: { type: "custom", formatter: priceText, minMove: 0.00000001 } });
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
    const placed = placeMarks(bars, marks);
    const dots = spots.flatMap((ms): SeriesMarker<Time>[] => {
      const time = ms / 1_000;
      return isTimestamp(time) ? [{ time, position: "belowBar", shape: "circle", color: token("--series-1"), size: 0.6 }] : [];
    });
    const arrows = placed.flatMap(({ time, mark }): SeriesMarker<Time>[] => {
        const at = time / 1_000;
        if (!isTimestamp(at)) return [];
        // An arrow points the way the order went: a long goes in up and comes out down.
        const buy = (mark.side === "long") === (mark.kind === "in");
        const color = mark.kind === "in" ? token("--accent-text") : token(mark.good === true ? "--gain" : "--loss");
        return [{ time: at, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color, text: placed.length > 24 ? "" : mark.text }];
      });
    // The chart wants its marks in order of time.
    createSeriesMarkers(series, [...arrows, ...dots].sort((a, b) => Number(a.time) - Number(b.time)));
    for (const l of levels) series.createPriceLine({ price: l.value, color: token(TONE[l.tone]), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: l.name });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [el, table, bars, marks, levels, lines, spots, pick, theme]);

  const every = Math.max(1, Math.ceil(bars.length / 60));
  return (
    <figure aria-labelledby={`${id}-t`} aria-describedby={`${id}-s`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`${id}-t`} className="text-lead font-semibold">
          {props.title}
        </h3>
        <button type="button" className="rounded-full px-2 py-1 text-small text-text-2 hover:bg-text/8 hover:text-text" aria-expanded={table} onClick={() => setTable((v) => !v)}>
          {table ? "Show chart" : "Show numbers"}
        </button>
      </div>
      <p id={`${id}-s`} className="sr-only">
        {props.summary}
      </p>
      <div hidden={table} ref={setEl} style={{ height: props.height ?? 320 }} className="mt-2" aria-hidden="true" />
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
                        {priceText(v)}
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
