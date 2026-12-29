import { useId, useMemo, useState, type PointerEvent, type ReactNode } from "react";
import { pathOf } from "../domain/corridor.js";
import { directionOf, formatUsdText, signedPct } from "../domain/format.js";
import { barTime } from "../domain/prices.js";
import { markOf, nearest, percentOf, plotOf, type Book, type BookRun } from "../domain/profile.js";
import { Segmented } from "./controls.js";
import { Link } from "./shell.js";
import { Badge, cx, type BadgeTone } from "./ui.js";
import { Figure } from "./figure.js";
import { TokenLogo } from "./ui/TokenLogo.js";
import { VenueMark } from "./ui/VenueMark.js";

// A person and what their strategies have made: the same parts on their own page and on the one
// they show to others.

/** Their picture, or a mark drawn from their name until they have one. */
export function Avatar(props: { src: string | null; seed: string; size: number }): ReactNode {
  const { src, size } = props;
  if (src !== null) return <img src={src} alt="" width={size} height={size} className="avatar" />;
  return (
    <svg aria-hidden viewBox="-1.5 -1.5 8 8" width={size} height={size} className="avatar avatar-mark" shapeRendering="crispEdges">
      {markOf(props.seed).map(([x, y]) => (
        <rect key={`${String(x)}-${String(y)}`} x={x} y={y} width="1" height="1" />
      ))}
    </svg>
  );
}

const signed = (text: string, unit: Book["unit"]): string => {
  const d = directionOf(text);
  const body = unit === "USD" ? formatUsdText(text.replace("-", "")) : text.replace("-", "");
  return `${d === "up" ? "+" : d === "down" ? "−" : ""}${body}`;
};
const toneOf = (text: string): string | undefined => ({ up: "gain", down: "loss", flat: undefined })[directionOf(text)];

function CurveChart(props: { book: Book }): ReactNode {
  const { book } = props;
  const id = useId();
  const plot = useMemo(() => plotOf(book.curve), [book.curve]);
  const [over, setOver] = useState<number | null>(null);
  const line = pathOf(plot.points.length === 1 ? [{ x: 0, y: plot.zero }, ...plot.points] : plot.points);
  const point = over === null ? null : nearest(plot, over);
  const end = plot.points.at(-1);
  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const box = e.currentTarget.getBoundingClientRect();
    setOver(((e.clientX - box.left) / box.width) * 100);
  };
  const shown = point ?? end;
  return (
    <div className="book-chart" role="img" aria-label={`Profit and loss over time, now ${signed(book.pnl, book.unit)}${book.unit === "SOL" ? " SOL" : ""}`} onPointerMove={move} onPointerLeave={() => setOver(null)}>
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="100" gradientUnits="userSpaceOnUse">
            <stop offset="0.35" stopColor="var(--accent)" stopOpacity="0.3" />
            <stop offset={plot.zero / 100} stopColor="var(--accent)" stopOpacity="0.02" />
            <stop offset={plot.zero / 100} stopColor="var(--loss)" stopOpacity="0.02" />
            <stop offset="1" stopColor="var(--loss)" stopOpacity="0.3" />
          </linearGradient>
          <linearGradient id={`${id}-l`} x1="0" x2="0" y1="0" y2="100" gradientUnits="userSpaceOnUse">
            <stop offset={plot.zero / 100} stopColor="var(--accent-line)" />
            <stop offset={plot.zero / 100} stopColor="var(--loss)" />
          </linearGradient>
        </defs>
        {end === undefined ? null : <path d={`${line}V${String(plot.zero)}H0Z`} fill={`url(#${id})`} />}
        <line x1="0" x2="100" y1={plot.zero} y2={plot.zero} stroke="var(--border)" strokeWidth="1" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />
        <path className="book-line" d={line} fill="none" stroke={plot.points.every((p) => p.y === plot.zero) ? "var(--text-2)" : `url(#${id}-l)`} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {point === null ? null : <line x1={point.x} x2={point.x} y1="30" y2="100" stroke="var(--text-2)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {shown === undefined ? null : <i aria-hidden className="stage-dot" data-tone={toneOf(shown.text)} style={{ left: `${String(shown.x)}%`, top: `${String(shown.y)}%` }} />}
      {point === null ? null : (
        <span aria-hidden className="book-tip num" style={{ left: `clamp(80px, ${String(point.x)}%, calc(100% - 80px))` }}>
          <b data-tone={toneOf(point.text)}>{signed(point.text, book.unit)}</b> {barTime(point.at)}
        </span>
      )}
    </div>
  );
}

const STATUS: Readonly<Record<string, readonly [string, BadgeTone]>> = {
  running: ["Running", "accent"],
  active: ["Running", "accent"],
  stopping: ["Stopping", "accent"],
  stopped: ["Stopped", "neutral"],
  passed: ["Passed", "gain"],
  breached: ["Stopped at a limit", "loss"],
};

function RunLine(props: { run: BookRun; unit: Book["unit"]; most: number }): ReactNode {
  const { run, unit } = props;
  const [word, tone] = STATUS[run.status] ?? [run.status, "neutral"];
  const pct = percentOf(run.pnl, run.starting);
  const share = props.most === 0 ? 0 : (Math.abs(Number(run.pnl)) / props.most) * 50;
  const down = directionOf(run.pnl) === "down";
  const inside = (
    <>
      {run.market === "Pump.fun" ? <VenueMark venue="pumpfun" size={32} /> : <TokenLogo symbol={run.market} size={32} />}
      <span className="min-w-0">
        <span className="block truncate text-lead font-medium">{run.name}</span>
        <span className="mt-1 flex items-center gap-2 text-text-2">
          {run.market} <Badge tone={tone}>{word}</Badge>
        </span>
      </span>
      <span aria-hidden className="book-bar">
        <i data-tone={toneOf(run.pnl)} style={{ width: `${String(share)}%`, ...(down ? { right: "50%" } : { left: "50%" }) }} />
      </span>
      <span className="text-right">
        <span className={cx("num block text-lead", toneOf(run.pnl) === "gain" && "text-gain", toneOf(run.pnl) === "loss" && "text-loss")}>
          {signed(run.pnl, unit)}
          {unit === "SOL" ? " SOL" : ""}
        </span>
        {pct === null ? null : <span className="num text-text-2">{signedPct(pct)}</span>}
      </span>
    </>
  );
  return run.to === null ? (
    <div className="book-run">{inside}</div>
  ) : (
    <Link to={run.to} className="book-run">
      {inside}
    </Link>
  );
}

const MODES = { paper: "paper", "pumpfun-paper": "paper", sandbox: "sandbox", live: "live", "pumpfun-live": "live" } satisfies Record<string, string>;

/** Someone's books: the total with its line, and every run under it. */
export function Books(props: { books: readonly Book[] }): ReactNode {
  const [picked, setPicked] = useState<string | null>(null);
  const book = props.books.find((b) => b.key === picked) ?? props.books[0];
  if (book === undefined) return null;
  const pct = percentOf(book.pnl, book.starting);
  const mode = Object.entries(MODES).find(([k]) => k === book.key)?.[1] ?? "";
  const most = Math.max(0, ...book.runs.map((r) => Math.abs(Number(r.pnl))));
  return (
    <>
      <section className="book" aria-label={book.label}>
        <div className="book-words">
          <div>
            <h2 className="text-text-2">Profit and loss, {mode}</h2>
            <p className="mt-2">
              <Figure value={signed(book.pnl, book.unit)} {...(book.unit === "SOL" ? { unit: "SOL" } : {})} />
            </p>
            <p className="mt-2 flex flex-wrap gap-x-3 text-lead text-text-2">
              {pct === null ? null : <span className={cx("num", toneOf(book.pnl) === "gain" && "text-gain", toneOf(book.pnl) === "loss" && "text-loss")}>{signedPct(pct)}</span>}
              <span>
                {book.count} {book.count === 1 ? "run" : "runs"}, {book.running} running
              </span>
            </p>
          </div>
          {props.books.length < 2 ? null : <Segmented label="Account" value={book.key} options={props.books.map((b) => ({ value: b.key, label: b.label }))} change={setPicked} />}
        </div>
        <CurveChart key={book.key} book={book} />
      </section>
      <section aria-labelledby="runs-h">
        <h2 id="runs-h" className="section-h">
          Runs
        </h2>
        <ul className="divide-y divide-border border-y border-border">
          {book.runs.map((r) => (
            <li key={r.key}>
              <RunLine run={r} unit={book.unit} most={most} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
