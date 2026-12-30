import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { pathOf } from "../domain/corridor.js";
import { shown } from "../domain/strategy-file.js";
import { dotAt, gridOf, peakOf, ridgesOf, stepTo, type Dot, type Spot, type Tried } from "../domain/terrain.js";
import { cx } from "./ui.js";

// A strategy's neighbours as a landscape: one variable runs along each ridge, the other from ridge to ridge, height is
// the return, lime where it made money. Every tested pair is a dot; the lines only join them.

export interface Place extends Tried {
  readonly own: boolean;
  readonly trades: number;
}
export interface LandscapeProps {
  readonly places: readonly Place[];
  /** Pairs still to come: flat ground until they are in. */
  readonly plan?: readonly Spot[];
  /** What a place is called: "Stop: 2 · Target: 3". */
  readonly name: (p: Spot) => string;
  /** The two variables. No `down`: there is one ridge. */
  readonly axes: { readonly along: string; readonly down: string | null };
  readonly height: number;
  readonly label: string;
  /** Tries the pair that was picked. */
  readonly use?: (p: Place) => void;
  readonly className?: string;
  /** What to call the version it was built with. */
  readonly mine?: string;
}

export const signedPct = (v: number): string => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const NOTHING: readonly never[] = [];
/** Flat ground for the first moment, before the server has said which pairs it will test. */
const BLANK = Array.from({ length: 24 }, (_, i) => ({ down: 1 + Math.floor(i / 2), along: 1 + (i % 2) }));

/** How tall the drawn ground is, its lowest point and a little room under it. */
export const tallOf = (ridges: ReturnType<typeof ridgesOf<Place>>, height: number): number => Math.min(height, Math.ceil(Math.max(0, ...ridges.flatMap((r) => r.points.map((p) => p.y)))) + 26);

export function Landscape(props: LandscapeProps): ReactNode {
  const { places, height } = props;
  const plan = props.plan ?? NOTHING;
  const id = useId();
  const box = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  const [at, setAt] = useState<Dot<Place> | null>(null);
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const seen = new ResizeObserver(() => setW(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const grid = useMemo(() => gridOf(places, places.length === 0 && plan.length === 0 ? BLANK : plan), [places, plan]);
  const ridges = useMemo(() => (w === 0 ? [] : ridgesOf(grid, w, height)), [grid, w, height]);
  const dots = useMemo(() => ridges.flatMap((r) => r.dots), [ridges]);
  // A new width or new results move the dots: point at the same pair where it is now.
  const picked = at === null ? null : (dots.find((d) => d.test.down === at.test.down && d.test.along === at.test.along) ?? null);
  const best = peakOf(dots);
  // Narrow plots get finer lines and points, or the ridges run together.
  const fine = w > 0 && w < 560 ? 0.62 : 1;
  const own = dots.find((d) => d.test.own) ?? null;
  const whole = places.length > 0 && ridges.every((r) => r.known);

  // Ground no version fell to is left out once every height is known.
  const tall = useMemo(() => (whole ? tallOf(ridges.length === 0 ? ridgesOf(grid, 800, height) : ridges, height) : height), [whole, ridges, grid, height]);

  const point = (e: PointerEvent<HTMLDivElement>): Dot<Place> | null => {
    const r = e.currentTarget.getBoundingClientRect();
    return dotAt(dots, e.clientX - r.left, e.clientY - r.top, e.pointerType === "touch" ? 44 : 28);
  };
  const onKey = (e: KeyboardEvent): void => {
    const from = picked ?? own ?? best;
    if (from === null) return;
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      setAt(picked === null ? from : stepTo(dots, from, e.key));
    } else if (e.key === "Enter" && picked !== null && props.use !== undefined) props.use(picked.test);
    else if (e.key === "Escape") setAt(null);
  };
  const first = grid.cols[0];
  const last = grid.cols.at(-1);
  return (
    <figure className={cx("land", props.className)}>
      <div
        ref={box}
        className="land-plot"
        // Until the width is known (or a script runs at all) the page's CSS may know the height better.
        style={{ height: w === 0 ? `var(--land-h, ${String(tall)}px)` : tall }}
        role="group"
        aria-label={props.label}
        aria-describedby={`${id}-how`}
        tabIndex={0}
        onKeyDown={onKey}
        onPointerMove={(e) => {
          if (e.pointerType !== "touch") setAt(point(e));
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setAt(null);
        }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          // Enter on the card's own button also lands here, with no place on the map.
          if (e.target instanceof Element && e.target.closest("button") !== null) return;
          setAt(dotAt(dots, e.clientX - r.left, e.clientY - r.top, 44));
        }}
      >
        {best === null ? null : <div aria-hidden className="land-glow" style={{ left: best.x, top: best.y }} />}
        <svg aria-hidden width="100%" height={w === 0 ? "100%" : tall}>
          <defs>
            {ridges.map((r) => {
              const rise = Math.max(1, r.foot - r.top);
              const zero = (r.foot - r.zero) / rise;
              return (
                <linearGradient key={r.key} id={`${id}${r.key}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={r.foot} y2={r.top - 0.5}>
                  <stop offset="0" stopColor="var(--text-2)" stopOpacity={0.16 + 0.3 * r.near} />
                  <stop offset={zero} stopColor="var(--text-2)" stopOpacity={0.3 + 0.4 * r.near} />
                  <stop offset={Math.min(1, zero + 0.06)} stopColor="var(--accent-line)" stopOpacity={0.55 + 0.35 * r.near} />
                  <stop offset="1" stopColor="var(--accent-strong)" />
                </linearGradient>
              );
            })}
          </defs>
          {ridges.map((r, i) => {
            const d = pathOf(r.points);
            const a = r.points[0];
            const b = r.points.at(-1);
            if (a === undefined || b === undefined) return null;
            return (
              <g key={`${r.key}${r.known ? "" : "?"}`} className={r.known ? "land-rise" : "land-wait"} style={{ animationDelay: `${String((r.known ? 14 : 45) * i)}ms` }}>
                <path d={`${d}V${String(Math.round(r.foot + 40))}H${String(a.x)}Z`} fill="var(--bg)" />
                <path d={d} fill="none" stroke={`url(#${id}${r.key})`} strokeWidth={(r.tested ? 1.6 : 0.8) * fine} strokeOpacity={r.tested ? 1 : 0.6} strokeLinejoin="round" />
                {r.dots.map((p) => (
                  <circle key={p.col} cx={p.x} cy={p.y} r={(1.2 + 0.9 * r.near) * fine} fill={p.test.value > 0 ? "var(--accent-line)" : "var(--text-2)"} opacity={0.45 + 0.5 * r.near} />
                ))}
              </g>
            );
          })}
        </svg>
        {whole && best !== null && picked === null ? <Flag at={best} tone="best" text={signedPct(best.test.value)} /> : null}
        {whole && own !== null && own !== best && picked === null ? <Flag at={own} tone="own" text={props.mine ?? "Yours"} /> : null}
        {picked === null ? null : (
          <>
            <i aria-hidden className="land-ring" style={{ left: picked.x, top: picked.y }} />
            <div className="land-card" data-under={picked.y < 170 ? "" : undefined} style={{ left: Math.min(Math.max(picked.x, 104), Math.max(104, w - 104)), top: picked.y }}>
              <b className={picked.test.value > 0 ? "text-gain" : picked.test.value < 0 ? "text-loss" : undefined}>{signedPct(picked.test.value)}</b>
              <span>{props.name(picked.test)}</span>
              <span>{picked.test.trades} trades</span>
              {props.use === undefined || picked.test.own ? null : (
                <button type="button" onClick={() => props.use?.(picked.test)}>
                  Try this version
                </button>
              )}
            </div>
          </>
        )}
        <p id={`${id}-how`} className="sr-only">
          Arrow keys move between the tested versions.
        </p>
        <p aria-live="polite" className="sr-only">
          {picked === null ? "" : `${props.name(picked.test)}: ${signedPct(picked.test.value)}, ${String(picked.test.trades)} trades`}
        </p>
      </div>
      {first === undefined || last === undefined || places.length === 0 ? (
        <figcaption className="land-axis" aria-hidden>
          <span>&nbsp;</span>
        </figcaption>
      ) : (
        <figcaption className="land-axis">
          <span>{shown(first)}</span>
          <span>
            {props.axes.along}
            {props.axes.down === null || grid.rows.length < 2 ? "" : `. Each ridge: ${props.axes.down}, ${shown(grid.rows[0] ?? 0)} at the back to ${shown(grid.rows.at(-1) ?? 0)} in front.`}
          </span>
          <span>{shown(last)}</span>
        </figcaption>
      )}
    </figure>
  );
}

function Flag(props: { at: Dot<Place>; tone: "best" | "own"; text: string }): ReactNode {
  return (
    <span aria-hidden className="land-flag" data-tone={props.tone} style={{ left: props.at.x, top: props.at.y }}>
      <b className="num">{props.text}</b>
    </span>
  );
}

/** Every version's equity over the same months, with one of them lit. */
export function Fan(props: { curves: readonly (readonly number[])[]; lit: readonly number[] | null; height: number; label: string }): ReactNode {
  const { curves, lit } = props;
  const { faint, bright, zero } = useMemo(() => {
    const all = lit === null ? curves : [...curves, lit];
    const long = Math.max(2, ...all.map((c) => c.length));
    const high = Math.max(10, ...all.flat());
    const low = Math.min(-10, ...all.flat());
    const y = (v: number): number => 4 + ((high - v) / (high - low)) * 92;
    const draw = (c: readonly number[]): string => pathOf(c.map((v, i) => ({ x: (i / (long - 1)) * 100, y: y(v) })));
    return { faint: curves.map(draw).join(""), bright: lit === null ? null : draw(lit), zero: y(0) };
  }, [curves, lit]);
  return (
    <svg role="img" aria-label={props.label} viewBox="0 0 100 100" preserveAspectRatio="none" className="fan" style={{ height: props.height }}>
      <line x1="0" x2="100" y1={zero} y2={zero} vectorEffect="non-scaling-stroke" />
      <path d={faint} vectorEffect="non-scaling-stroke" />
      {bright === null ? null : (
        <>
          <path d={bright} data-halo="" vectorEffect="non-scaling-stroke" />
          <path d={bright} data-lit="" vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  );
}
