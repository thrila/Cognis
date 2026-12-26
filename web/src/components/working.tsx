import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";

// Shown while something long runs: a tape of bars read by a playhead, the steps it is really on,
// and the seconds gone. The bars are a drawing, not prices; the steps are true.

const WIDTH = 100;
const COUNT = 34;
/** A fixed walk, so every loader draws the same quiet picture. */
const BARS = Array.from({ length: COUNT }, (_, i) => {
  const at = (n: number): number => 50 + 17 * Math.sin(n * 0.42) + 11 * Math.sin(n * 1.13 + 1) - n * 0.35;
  return { open: at(i), close: at(i + 1), wick: 3 + 3 * Math.abs(Math.sin(i * 2.3)) };
});

function Bars(props: { lit: boolean }): ReactNode {
  const w = WIDTH / COUNT;
  return (
    <svg viewBox={`0 0 ${String(WIDTH)} 100`} preserveAspectRatio="none" className={props.lit ? "tape-lit" : "tape-dim"}>
      {BARS.map((b, i) => {
        const top = Math.min(b.open, b.close);
        return (
          <g key={i} data-up={b.close < b.open ? "" : undefined}>
            <line x1={(i + 0.5) * w} x2={(i + 0.5) * w} y1={top - b.wick} y2={Math.max(b.open, b.close) + b.wick} vectorEffect="non-scaling-stroke" />
            <rect x={(i + 0.2) * w} width={w * 0.6} y={top} height={Math.max(1.4, Math.abs(b.close - b.open))} />
          </g>
        );
      })}
    </svg>
  );
}

export function Tape(): ReactNode {
  return (
    <div className="tape" aria-hidden>
      <Bars lit={false} />
      <div className="tape-window">
        <Bars lit />
      </div>
      <div className="tape-head" />
    </div>
  );
}

export function Working(props: { title: string; steps: readonly { label: string; state: "done" | "now" | "next" }[]; note?: string }): ReactNode {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const from = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="working ink">
      <Tape />
      <div className="working-text">
        <p role="status" className="display">
          {props.title}
        </p>
        <span className="num text-text-2" aria-hidden>
          {seconds} s
        </span>
      </div>
      <ol>
        {props.steps.map((s) => (
          <li key={s.label} data-state={s.state}>
            <i aria-hidden>{s.state === "done" ? <Check size={11} strokeWidth={3} /> : null}</i>
            {s.label}
          </li>
        ))}
      </ol>
      {props.note === undefined ? null : <p className="text-[13px] text-text-2">{props.note}</p>}
    </div>
  );
}
