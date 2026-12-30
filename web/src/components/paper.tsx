import type { ReactNode } from "react";
import type { Block, FigureName, Status } from "../data/paper.js";
import { pathOf } from "../domain/corridor.js";
import { luckBar } from "../domain/sweep.js";
import { badge, type BadgeTone } from "./ui/recipe.js";

// The parts of the lite paper's page: its text, its tables and three small figures.

const SAID: Record<Status, { readonly text: string; readonly tone: BadgeTone }> = {
  now: { text: "Today", tone: "accent" },
  off: { text: "Built, off", tone: "warn" },
  next: { text: "Next", tone: "neutral" },
};
export function StatusMark(props: { status: Status }): ReactNode {
  const { text, tone } = SAID[props.status];
  return <span className={badge(tone, "shrink-0 whitespace-nowrap")}>{text}</span>;
}

const [W, H] = [560, 200];
const [LEFT, TOP, BOTTOM] = [44, 12, 172];

/** One line over a plain grid. `x` and `y` run from 0 to 1. */
function Curve(props: { label: string; points: readonly { readonly x: number; readonly y: number }[]; across: readonly (readonly [number, string])[]; up: readonly (readonly [number, string])[] }): ReactNode {
  const x = (v: number): number => LEFT + v * (W - LEFT - 16);
  const y = (v: number): number => BOTTOM - v * (BOTTOM - TOP);
  return (
    <svg viewBox={`0 0 ${String(W)} ${String(H)}`} role="img" aria-label={props.label} className="block w-full">
      {props.up.map(([v, text]) => (
        <g key={text}>
          <line x1={LEFT} x2={W - 16} y1={y(v)} y2={y(v)} className="stroke-border" />
          <text x={LEFT - 8} y={y(v) + 4} textAnchor="end" className="fill-muted text-note">
            {text}
          </text>
        </g>
      ))}
      {props.across.map(([v, text]) => (
        <text key={text} x={x(v)} y={H - 6} textAnchor="middle" className="fill-muted text-note">
          {text}
        </text>
      ))}
      <path d={pathOf(props.points.map((p) => ({ x: x(p.x), y: y(p.y) })))} fill="none" strokeWidth={2.5} strokeLinejoin="round" className="stroke-accent" />
    </svg>
  );
}

const steps = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => i / n);
const LUCK = steps(80).map((x) => ({ x, y: luckBar(10 ** (3 * x)) / 4 }));
const SURE = steps(100).map((x) => ({ x, y: x * 5 <= 1 ? 0 : 1 - 1 / (x * 5) ** 2 }));

function Rounds(): ReactNode {
  return (
    <div role="img" aria-label="Three rounds. In each, size is set on older bars and tested on the bars after them. The newest fifth is sealed until the end." className="grid grid-cols-[repeat(4,1fr)_1.1fr] gap-1.5 text-note">
      {[1, 2, 3].map((n) => (
        <div key={n} className="contents">
          <span className="rounded-input bg-surface-2 px-3 py-2.5" style={{ gridColumn: `1 / ${String(n + 1)}`, gridRow: n }}>
            Set size
          </span>
          <span className="rounded-input bg-accent px-3 py-2.5 font-medium text-accent-ink" style={{ gridColumn: n + 1, gridRow: n }}>
            Test
          </span>
        </div>
      ))}
      <span className="grid place-items-center rounded-input border border-dashed border-border px-2 text-center font-medium" style={{ gridColumn: 5, gridRow: "1 / 4" }}>
        Sealed fifth
      </span>
    </div>
  );
}

function Figure(props: { name: FigureName }): ReactNode {
  switch (props.name) {
    case "luck":
      return <Curve label="The bar rises from 0 for one test to 3.7 for a thousand." points={LUCK} across={[[0, "1 test"], [1 / 3, "10"], [2 / 3, "100"], [0.97, "1,000"]]} up={[[0, "0"], [0.25, "1"], [0.5, "2"], [0.75, "3"], [1, "4"]]} />;
    case "size":
      return <Curve label="Nothing up to t of 1, three quarters at 2, and nearly all by 5." points={SURE} across={[[0, "0"], [0.2, "1"], [0.4, "2"], [0.6, "3"], [0.8, "4"], [1, "5"]]} up={[[0, "0%"], [0.5, "50%"], [1, "100%"]]} />;
    case "rounds":
      return <Rounds />;
  }
}

export function PaperBlock(props: { block: Block }): ReactNode {
  const b = props.block;
  switch (b.kind) {
    case "text":
      return <p className="mt-4 text-large leading-7 text-muted">{b.text}</p>;
    case "head":
      return <h3 className="mt-9 text-head font-semibold tracking-tight">{b.text}</h3>;
    case "list":
      return (
        <ul className="mt-5 list-disc space-y-2 pl-5 text-large leading-7 text-muted marker:text-accent-text">
          {b.items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      );
    case "cards":
      return (
        <div className="mt-7 grid gap-3 sm:grid-cols-3">
          {b.items.map(([title, body]) => (
            <div key={title} className="rounded-card border border-border bg-surface p-5">
              <h3 className="text-lead font-semibold">{title}</h3>
              <p className="mt-2 text-lead leading-6 text-muted">{body}</p>
            </div>
          ))}
        </div>
      );
    case "rows":
      return (
        <div role="table" aria-label={b.head.join(", ")} className="mt-7 border-t border-border">
          <div role="row" className="sr-only">
            <span role="columnheader">{b.head[0]}</span>
            <span role="columnheader">{b.head[1]}</span>
            {b.rows.some((r) => r[2] !== undefined) ? <span role="columnheader">Status</span> : null}
          </div>
          {b.rows.map(([name, body, status]) => (
            <div role="row" key={name} className="grid grid-cols-[1fr_auto] items-start gap-x-6 gap-y-1 border-b border-border py-3.5 text-lead leading-6 sm:grid-cols-[180px_1fr_auto]">
              <span role="cell" className="font-medium">
                {name}
              </span>
              <span role="cell" className="col-span-2 row-start-2 text-muted sm:col-span-1 sm:row-start-auto">
                {body}
              </span>
              {status === undefined ? null : (
                <span role="cell">
                  <StatusMark status={status} />
                </span>
              )}
            </div>
          ))}
        </div>
      );
    case "formula":
      return (
        <div className="mt-6 rounded-card border border-border bg-surface p-5">
          <p className="num text-head font-medium">{b.text}</p>
          <p className="mt-2 text-lead leading-6 text-muted">{b.note}</p>
        </div>
      );
    case "figure":
      return (
        <figure className="m-0 mt-7 rounded-card border border-border bg-surface p-5">
          <Figure name={b.name} />
          <figcaption className="mt-3 text-small text-muted">{b.caption}</figcaption>
        </figure>
      );
    case "code":
      return (
        <pre tabIndex={0} aria-label="A whole strategy" className="mt-7 overflow-x-auto rounded-card border border-border bg-surface p-5 font-mono text-small leading-6">
          {b.text}
        </pre>
      );
  }
}
