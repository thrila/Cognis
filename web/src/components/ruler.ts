import type { IPrimitivePaneRenderer, ISeriesPrimitive, SeriesAttachedParameter, Time, UTCTimestamp } from "lightweight-charts";
import { measured } from "../domain/prices.js";
import { token } from "../platform/theme.js";

// A line between two points of a chart, with how far apart they are.

export interface Point {
  readonly time: number;
  readonly price: number;
}
export interface Ruler extends ISeriesPrimitive<Time> {
  set(a: Point | null, b: Point | null): void;
}
type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];
const isStamp = (n: number): n is UTCTimestamp => Number.isInteger(n) && n >= 0;

export function newRuler(format: (v: number) => string): Ruler {
  let on: SeriesAttachedParameter<Time> | null = null;
  let ends: readonly [Point, Point] | null = null;
  const ink = { line: token("--accent-line"), fill: token("--accent"), text: token("--accent-ink"), font: token("--font-sans") };
  const spot = (p: Point): [number, number] | null => {
    const at = p.time / 1_000;
    const [x, y] = [isStamp(at) ? (on?.chart.timeScale().timeToCoordinate(at) ?? null) : null, on?.series.priceToCoordinate(p.price) ?? null];
    return x === null || y === null ? null : [x, y];
  };
  const draw = (target: Target): void =>
    target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
      const [from, to] = ends === null ? [null, null] : [spot(ends[0]), spot(ends[1])];
      if (ends === null || from === null || to === null) return;
      c.strokeStyle = ink.line;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(...from);
      c.lineTo(...to);
      c.stroke();
      const text = measured(ends[0], ends[1], format);
      c.font = `600 13px ${ink.font}`;
      const wide = c.measureText(text).width + 20;
      const x = Math.max(4, Math.min(mediaSize.width - wide - 4, to[0] - wide / 2));
      const y = Math.max(4, Math.min(mediaSize.height - 32, to[1] + (to[1] > from[1] ? 12 : -40)));
      c.fillStyle = ink.fill;
      c.beginPath();
      c.roundRect(x, y, wide, 28, 6);
      c.fill();
      c.fillStyle = ink.text;
      c.textBaseline = "middle";
      c.fillText(text, x + 10, y + 15);
    });
  const views = [{ zOrder: () => "top" as const, renderer: () => ({ draw }) }];
  return {
    set: (a, b) => {
      ends = a === null || b === null ? null : [a, b];
      on?.requestUpdate();
    },
    attached: (p) => {
      on = p;
    },
    detached: () => {
      on = null;
    },
    paneViews: () => views,
  };
}
