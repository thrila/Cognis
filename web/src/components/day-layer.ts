import type { IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time, UTCTimestamp } from "lightweight-charts";
import type { DayLevels } from "../api/schemas.js";
import { dayParts } from "../domain/day-levels.js";
import type { Bar } from "../domain/prices.js";
import { token } from "../platform/theme.js";

// The day's levels under the prices, and the bars someone circled over them. One layer, drawn by
// hand, because a line series would join one day's end to the next one's start.

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];
const stamp = (ms: number): UTCTimestamp | null => {
  const s = ms / 1_000;
  return isStamp(s) ? s : null;
};
const isStamp = (n: number): n is UTCTimestamp => Number.isInteger(n) && n >= 0;

/** How much of a day's width its profile may take. */
const WIDEST = 0.42;

export function dayLayer(bars: readonly Bar[], day: DayLevels | null, circled: readonly number[]): ISeriesPrimitive<Time> {
  let chart: SeriesAttachedParameter<Time>["chart"] | null = null;
  let series: ISeriesApi<SeriesType> | null = null;
  const parts = day === null ? [] : dayParts(bars, day);
  const ink = { mid: token("--text"), band: token("--text-2"), poc: token("--loss"), circle: token("--series-1") };
  const X = (i: number): number | null => {
    const at = stamp(bars[i]?.[0] ?? -1);
    return at === null || chart === null ? null : chart.timeScale().timeToCoordinate(at);
  };
  const Y = (price: number): number | null => series?.priceToCoordinate(price) ?? null;

  const under = (target: Target): void =>
    target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
      for (const p of parts) {
        const [left, right] = [X(p.from), X(p.to)];
        if (left === null || right === null || right < 0 || left > mediaSize.width) continue;
        const line = (k: number): [number, number][] =>
          p.bands.flatMap((b, n): [number, number][] => {
            const [x, y] = [X(p.from + n), b === null ? null : Y(b.mid + k * b.sigma)];
            return x === null || y === null ? [] : [[x, y]];
          });
        const trace = (all: readonly [number, number][]): void => all.forEach(([x, y], n) => (n === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
        // Between one and two deviations: far from the average, on either side.
        for (const s of [1, -1]) {
          c.globalAlpha = 0.1;
          c.fillStyle = ink.band;
          c.beginPath();
          trace([...line(s), ...line(2 * s).reverse()]);
          c.fill();
        }
        // The profile of a day that is over sits at its own left, faint: it was not known until its end.
        const first = bars[p.from]?.[0] ?? 0;
        const own = day?.days.find((d) => Math.floor(d.from / 86_400_000) === Math.floor(first / 86_400_000));
        const rows = own?.rows;
        if (own !== undefined && rows !== undefined && own.row !== undefined) {
          const most = Math.max(1, ...rows.map((r) => r[1]));
          const wide = Math.max(24, (right - left) * WIDEST);
          for (const [price, n] of rows) {
            const [top, bottom] = [Y(price + own.row), Y(price)];
            if (top === null || bottom === null) continue;
            const busiest = price < own.poc && own.poc < price + own.row;
            c.globalAlpha = busiest ? 0.55 : price >= own.low && price < own.high ? 0.26 : 0.12;
            c.fillStyle = busiest ? ink.poc : ink.band;
            c.fillRect(left, top, (n / most) * wide, Math.max(1, bottom - top - (bottom - top > 3 ? 1 : 0)));
          }
        }
        for (const [k, color, width, alpha] of [[0, ink.mid, 1.6, 0.9], [1, ink.band, 1, 0.65], [-1, ink.band, 1, 0.65]] as const) {
          c.globalAlpha = alpha;
          c.strokeStyle = color;
          c.lineWidth = width;
          c.beginPath();
          trace(line(k));
          c.stroke();
        }
        if (p.before !== null) {
          const level = (price: number, color: string, dash: number[], alpha: number): void => {
            const y = Y(price);
            if (y === null) return;
            c.globalAlpha = alpha;
            c.strokeStyle = color;
            c.lineWidth = 1;
            c.setLineDash(dash);
            c.beginPath();
            c.moveTo(left, y);
            c.lineTo(right, y);
            c.stroke();
            c.setLineDash([]);
          };
          level(p.before.poc, ink.poc, [], 0.9);
          level(p.before.high, ink.band, [4, 4], 0.7);
          level(p.before.low, ink.band, [4, 4], 0.7);
        }
      }
      c.globalAlpha = 1;
    });
  const over = (target: Target): void =>
    target.useMediaCoordinateSpace(({ context: c }) => {
      c.strokeStyle = ink.circle;
      c.lineWidth = 2;
      for (const time of circled) {
        const i = bars.findIndex((b) => b[0] === time);
        const bar = bars[i];
        if (bar === undefined) continue;
        const [x, top, bottom] = [X(i), Y(bar[2]), Y(bar[3])];
        if (x === null || top === null || bottom === null) continue;
        c.beginPath();
        c.ellipse(x, (top + bottom) / 2, 13, Math.max(13, (bottom - top) / 2 + 8), 0, 0, 2 * Math.PI);
        c.stroke();
      }
    });
  const views = [
    { zOrder: () => "bottom" as const, renderer: () => ({ draw: under }) },
    { zOrder: () => "top" as const, renderer: () => ({ draw: over }) },
  ];
  return {
    attached: (p: SeriesAttachedParameter<Time>) => {
      // The layer is attached to one chart, for as long as that chart lives.
      ({ chart } = p);
      series = p.series;
      p.requestUpdate();
    },
    detached: () => {
      chart = null;
      series = null;
    },
    paneViews: () => views,
  };
}
