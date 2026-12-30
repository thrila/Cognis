import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { nearest, pathOf, placeLabels, scaleFor, type CorridorLine, type CorridorPoint } from "../domain/corridor.js";

// The corridor, Cognis's one picture: equity between the floors that stop it and the target that
// passes it. The same drawing is used for a backtest, a running deployment and the home page.
// Lines stretch with the box; labels are HTML, so text never stretches.

export type LineTone = "target" | "yours" | "program";
export interface ToneLine extends CorridorLine {
  readonly tone: LineTone;
}

const STROKE: Record<LineTone, { color: string; dash?: string }> = {
  target: { color: "var(--text-2)", dash: "2 4" },
  yours: { color: "var(--accent-text)" },
  program: { color: "var(--loss)" },
};
const LABEL_GAP = 19;
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const dollars = (v: number): string => `$${v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const cents = (v: number): string => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function CorridorFrame(props: { lines: readonly ToneLine[]; low: number; high: number; height: number; children: ReactNode; overlay?: ReactNode; compact?: boolean }): ReactNode {
  const hatch = useId();
  const s = scaleFor(0, 1, props.low, props.high);
  const floor = props.lines.find((l) => l.tone === "program");
  const labels = placeLabels(props.lines.map((l) => ({ key: l.key, y: s.y(l.value) })), props.height, LABEL_GAP);
  return (
    <div className="corridor" style={{ height: props.height }}>
      <div className="corridor-plot">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="scale(0.12 0.4) rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--loss)" strokeWidth="1.4" opacity="0.5" />
            </pattern>
          </defs>
          {floor === undefined ? null : <rect x="0" width="100" y={s.y(floor.value)} height={100 - s.y(floor.value)} fill={`url(#${hatch})`} />}
          {props.lines.map((l) => (
            <line key={l.key} x1="0" x2="100" y1={s.y(l.value)} y2={s.y(l.value)} stroke={STROKE[l.tone].color} strokeWidth={l.tone === "target" ? 1 : 1.25} strokeDasharray={STROKE[l.tone].dash} vectorEffect="non-scaling-stroke" />
          ))}
          {props.children}
        </svg>
        {props.overlay}
      </div>
      {props.compact === true ? null : (
        <ul className="corridor-labels">
          {props.lines.map((l) => (
            <li key={l.key} data-tone={l.tone} style={{ top: labels.get(l.key) }}>
              <span>{l.label}</span> <b className="num">{dollars(l.value)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface CorridorProps {
  readonly points: readonly CorridorPoint[];
  readonly lines: readonly ToneLine[];
  readonly height?: number;
  /** What the drawing shows, for people who cannot see it. */
  readonly label: string;
  readonly compact?: boolean;
}

export function Corridor(props: CorridorProps): ReactNode {
  const { points, lines } = props;
  const [at, setAt] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement | null>(null);
  const height = props.height ?? 300;

  const values = [...lines.map((l) => l.value), ...points.map((p) => p.equity)];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min) * 0.07;
  const from = points[0]?.at ?? 0;
  const to = points.at(-1)?.at ?? 1;
  const s = scaleFor(from, to, min - pad, max + pad);
  const equity = points.map((p) => ({ x: s.x(p.at), y: s.y(p.equity) }));
  const day = points.flatMap((p) => (p.floor === undefined ? [] : [{ x: s.x(p.at), y: s.y(p.floor) }]));
  const last = points.at(-1);
  const picked = at === null ? null : (points[at] ?? null);
  const shown = picked ?? last;

  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const box = plot.current?.getBoundingClientRect();
    if (box === undefined || box.width === 0) return;
    setAt(nearest(points, from, to, Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))));
  };
  const key = (e: KeyboardEvent): void => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (step === 0) return;
    e.preventDefault();
    setAt((i) => Math.min(points.length - 1, Math.max(0, (i ?? points.length - 1) + step)));
  };

  if (props.compact === true)
    return (
      <div role="img" aria-label={props.label}>
        <CorridorFrame lines={lines} low={min - pad} high={max + pad} height={height} compact>
          <path d={pathOf(equity)} fill="none" stroke="var(--accent-line)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </CorridorFrame>
      </div>
    );

  return (
    <figure className="m-0">
      <figcaption className="mb-2 flex min-h-5 flex-wrap items-baseline gap-x-3 text-note text-text-2">
        {shown === undefined ? (
          "Waiting for the first price."
        ) : (
          <>
            <span className="text-lead font-semibold text-text num">{cents(shown.equity)}</span>
            <time dateTime={new Date(shown.at).toISOString()}>{new Date(shown.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
            {shown.floor === undefined ? null : (
              <span className="inline-flex items-center gap-1.5">
                <svg aria-hidden="true" width="18" height="3">
                  <line x1="0" x2="18" y1="1.5" y2="1.5" stroke="var(--warn)" strokeWidth="1.5" strokeDasharray="4 3" />
                </svg>
                Stop for the day {cents(shown.floor)}
              </span>
            )}
          </>
        )}
      </figcaption>
      <div
        ref={plot}
        role="slider"
        tabIndex={0}
        aria-label={props.label}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, points.length - 1)}
        aria-valuenow={at ?? Math.max(0, points.length - 1)}
        aria-valuetext={shown === undefined ? "no data yet" : `${cents(shown.equity)} on ${new Date(shown.at).toLocaleString()}`}
        onPointerMove={move}
        onPointerLeave={() => setAt(null)}
        onKeyDown={key}
        className="corridor-touch"
      >
        <CorridorFrame
          lines={lines}
          low={min - pad}
          high={max + pad}
          height={height}
          overlay={
            shown === undefined ? null : (
              <>
                {picked === null ? null : <i aria-hidden="true" className="corridor-cross" style={{ left: `${String(s.x(shown.at))}%` }} />}
                <i aria-hidden="true" className="corridor-dot" style={{ left: `${String(s.x(shown.at))}%`, top: `${String(s.y(shown.equity))}%` }} />
              </>
            )
          }
        >
          {day.length === 0 ? null : <path d={pathOf(day, true)} fill="none" stroke="var(--warn)" strokeWidth="1.25" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
          {/* Filled to where it started: above is made, below is lost. */}
          {equity.length < 2 ? null : <path d={`${pathOf(equity)}L${String(equity.at(-1)?.x ?? 100)},${String(equity[0]?.y ?? 0)}Z`} fill={(last?.equity ?? 0) < (points[0]?.equity ?? 0) ? "var(--loss)" : "var(--accent)"} opacity="0.16" />}
          <path d={pathOf(equity)} fill="none" stroke="var(--accent-line)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </CorridorFrame>
      </div>
      {points.length < 2 ? null : (
        <div aria-hidden="true" className="corridor-days num">
          {[0, 0.25, 0.5, 0.75, 1].map((p) => (
            <span key={p}>{DAY.format(from + (to - from) * p)}</span>
          ))}
        </div>
      )}
    </figure>
  );
}
