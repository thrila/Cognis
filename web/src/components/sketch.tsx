import type { ReactNode } from "react";
import { reward } from "../domain/runway.js";

// Small drawings of a playbook: the setup a template waits for, and what a playbook risks
// beside what it aims for. The setups are drawings, not prices.

type Bar = readonly [open: number, close: number];
/** 0 is the bottom of the drawing, 100 the top. `at`: the bar it enters on. `line`: what it watches. */
const SETUPS: Readonly<Record<string, { bars: readonly Bar[]; at: number; side: "long" | "short"; line: string }>> = {
  pullback: { bars: [[30, 42], [42, 52], [52, 64], [64, 56], [56, 47], [47, 42], [42, 52], [52, 66], [66, 78], [78, 88]], at: 6, side: "long", line: "M0 86C60 72 120 56 200 34" },
  breakout: { bars: [[38, 48], [48, 40], [40, 52], [52, 43], [43, 53], [53, 45], [45, 64], [64, 74], [74, 70], [70, 86]], at: 6, side: "long", line: "M0 44H200" },
  stretch: { bars: [[30, 34], [34, 31], [31, 42], [42, 58], [58, 74], [74, 88], [88, 79], [79, 66], [66, 55], [55, 46]], at: 6, side: "short", line: "M0 60H200" },
  momentum: { bars: [[14, 18], [18, 16], [16, 24], [24, 32], [32, 30], [30, 42], [42, 54], [54, 66], [66, 78], [78, 92]], at: 6, side: "long", line: "M0 92C80 84 140 70 200 62" },
  cross: { bars: [[62, 54], [54, 46], [46, 40], [40, 34], [34, 40], [40, 48], [48, 58], [58, 66], [66, 74], [74, 80]], at: 6, side: "long", line: "M0 34C60 54 110 60 200 40" },
  session: { bars: [[44, 46], [46, 43], [43, 45], [45, 44], [44, 47], [47, 60], [60, 72], [72, 80], [80, 77], [77, 86]], at: 6, side: "long", line: "M96 0V100" },
};

export function SetupSketch(props: { id: string }): ReactNode {
  const s = SETUPS[props.id];
  if (s === undefined) return null;
  return (
    <svg className="sketch" viewBox="0 -8 200 116" aria-hidden="true">
      <path d={s.line} className="sketch-line" />
      {s.bars.map(([open, close], i) => {
        const x = 10 + i * 20;
        const top = 100 - Math.max(open, close);
        return (
          <g key={i} data-in={i >= s.at ? "" : undefined} data-up={close > open ? "" : undefined}>
            <path d={`M${String(x)} ${String(top - 5)}V${String(105 - Math.min(open, close))}`} />
            <rect x={x - 5} y={top} width="10" height={Math.abs(close - open)} rx="1.5" />
          </g>
        );
      })}
      <path className="sketch-mark" d={s.side === "long" ? "M130 93l6 9h-12z" : "M130 2l6 -9h-12z"} />
    </svg>
  );
}

/** Loss at the stop to the left, gain at the target to the right, on one scale. */
export function RiskReward(props: { stop: number; take: number | undefined }): ReactNode {
  const r = reward(props.stop, props.take);
  return (
    <span className="rr" role="img" aria-label={`Stops at ${String(props.stop)}%${props.take === undefined ? ", no target" : `, aims for ${String(props.take)}%`}`}>
      <span className="rr-side" aria-hidden>
        <b className="num">-{props.stop}%</b>
        <i className="rr-risk" style={{ width: `${String(r.risk * 0.56)}px` }} />
      </span>
      <span className="rr-side" aria-hidden>
        <i className={r.gain === null ? "rr-open" : "rr-gain"} style={{ width: `${String((r.gain ?? 100) * 0.56)}px` }} />
        <b className="num">{props.take === undefined ? "runs" : `+${String(props.take)}%`}</b>
      </span>
    </span>
  );
}
