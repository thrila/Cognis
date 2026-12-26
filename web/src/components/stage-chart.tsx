import { useId, type ReactNode } from "react";
import { pathOf, placeLabels } from "../domain/corridor.js";
import { priceText, type Bar } from "../domain/prices.js";
import { shownBars, stageScale, type Deal } from "../domain/stage.js";

// The live price across the whole width. The market is grey; the user's own trades, their stop
// and their target are what is in colour.

export interface Open {
  readonly side: string;
  readonly entry: number;
  readonly stop: number;
  readonly take: number | null;
}

export function StageChart(props: { bars: readonly Bar[]; deals: readonly Deal[]; open: Open | null; height: number; label: string }): ReactNode {
  const { open, height } = props;
  const id = useId();
  const begun = props.deals.find((d) => d.to === null)?.from ?? null;
  const bars = shownBars(props.bars, open === null ? null : begun);
  const last = bars.at(-1);
  if (last === undefined) return <div style={{ height }} />;
  const now = last[4];
  const s = stageScale(bars, open === null ? [] : [open.entry, open.stop, ...(open.take === null ? [] : [open.take])]);
  const at = s.x(last[0]) ?? 0;
  const from = begun === null ? at : (s.x(begun) ?? 0);
  const winning = open !== null && (open.side === "short" ? now <= open.entry : now >= open.entry);
  const box = (a: number, b: number): { y: number; height: number } => ({ y: Math.min(s.y(a), s.y(b)), height: Math.abs(s.y(a) - s.y(b)) });
  const lines = [
    ...(open === null ? [] : [{ key: "stop", tone: "loss", text: `Stop ${priceText(open.stop)}`, y: s.y(open.stop) }]),
    ...(open?.take == null ? [] : [{ key: "take", tone: "gain", text: `Target ${priceText(open.take)}`, y: s.y(open.take) }]),
    { key: "now", tone: "now", text: priceText(now), y: s.y(now) },
  ];
  const places = placeLabels(lines, height, 30);
  const bodies = (up: boolean): string =>
    bars.map((b, i) => {
      if (b[4] >= b[1] !== up) return "";
      const x = i * s.step;
      const { y, height: h } = box(b[1], b[4]);
      return `M${(x + s.step * 0.2).toFixed(3)} ${y.toFixed(3)}h${(s.step * 0.6).toFixed(3)}v${Math.max(0.25, h).toFixed(3)}h-${(s.step * 0.6).toFixed(3)}z`;
    }).join("");
  const wicks = (up: boolean): string => bars.map((b, i) => (b[4] >= b[1] === up ? `M${((i + 0.5) * s.step).toFixed(3)} ${s.y(b[2]).toFixed(3)}V${s.y(b[3]).toFixed(3)}` : "")).join("");
  return (
    <div className="stage-chart" style={{ height }} role="img" aria-label={props.label}>
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor={winning ? "var(--accent)" : "var(--loss)"} stopOpacity="0.05" />
            <stop offset="1" stopColor={winning ? "var(--accent)" : "var(--loss)"} stopOpacity="0.34" />
          </linearGradient>
        </defs>
        {open === null ? null : (
          <>
            <rect x={from} width={Math.max(0, 100 - from)} {...box(open.entry, open.stop)} fill="var(--loss)" opacity="0.06" />
            <rect x={from} width={Math.max(s.step, at - from)} {...box(open.entry, now)} fill={`url(#${id})`} />
          </>
        )}
        {[true, false].map((up) => (
          <g key={String(up)} stroke={up ? "var(--bar-up)" : "var(--bar-down)"} fill={up ? "var(--bar-up)" : "var(--bar-down)"}>
            <path d={wicks(up)} vectorEffect="non-scaling-stroke" strokeWidth="1" />
            <path d={bodies(up)} stroke="none" />
          </g>
        ))}
        {props.deals.map((d) => {
          const a = s.x(d.from);
          const b = d.to === null ? null : s.x(d.to);
          if (a === null || b === null || d.exit === null) return null;
          return <path key={d.from} d={pathOf([{ x: a, y: s.y(d.entry) }, { x: b, y: s.y(d.exit) }])} fill="none" stroke={d.good ? "var(--accent-line)" : "var(--loss)"} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
        })}
        {open === null ? null : (
          <>
            <line x1={from} x2="100" y1={s.y(open.entry)} y2={s.y(open.entry)} stroke="var(--text)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <line x1={from} x2="100" y1={s.y(open.stop)} y2={s.y(open.stop)} stroke="var(--loss)" strokeWidth="1" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
            {open.take === null ? null : <line x1={from} x2="100" y1={s.y(open.take)} y2={s.y(open.take)} stroke="var(--accent-line)" strokeWidth="1" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />}
          </>
        )}
      </svg>
      <i aria-hidden className="stage-dot" data-tone={open === null ? undefined : winning ? "gain" : "loss"} style={{ left: `${String(at)}%`, top: `${String(s.y(now))}%` }} />
      {lines.map((l) => (
        <span key={l.key} aria-hidden className="stage-pill num" data-tone={l.tone} style={{ top: places.get(l.key) }}>
          {l.text}
        </span>
      ))}
    </div>
  );
}

/** The same place for a run with no single price: what the account is worth, over time. */
export function StageLine(props: { points: readonly { readonly at: number; readonly value: number }[]; floor: number; height: number; label: string }): ReactNode {
  const { points, height } = props;
  const id = useId();
  const values = [...points.map((p) => p.value), props.floor];
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const from = points[0]?.at ?? 0;
  const wide = (points.at(-1)?.at ?? 1) - from || 1;
  const y = (v: number): number => 90 - ((v - low) / span) * 50;
  const line = points.map((p) => ({ x: ((p.at - from) / wide) * 80, y: y(p.value) }));
  const end = line.at(-1);
  const d = pathOf(line);
  return (
    <div className="stage-chart" style={{ height }} role="img" aria-label={props.label}>
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {end === undefined ? null : <path d={`${d}V100H0Z`} fill={`url(#${id})`} />}
        <path d={d} fill="none" stroke="var(--accent-line)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <line x1="0" x2="100" y1={y(props.floor)} y2={y(props.floor)} stroke="var(--loss)" strokeWidth="1" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
      </svg>
      {end === undefined ? null : <i aria-hidden className="stage-dot" data-tone="gain" style={{ left: `${String(end.x)}%`, top: `${String(end.y)}%` }} />}
      <span aria-hidden className="stage-pill num" data-tone="loss" style={{ top: `${String(y(props.floor))}%` }}>
        We stop {props.floor.toFixed(3)}
      </span>
    </div>
  );
}
