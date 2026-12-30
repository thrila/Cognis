import type { ReactNode } from "react";
import type { MarketAlert, Sure } from "../api/schemas.js";
import { barTime } from "../domain/prices.js";
import { Badge } from "./ui.js";

// How sure a market pattern is, drawn: how often it worked with the range that could be luck,
// against how often any bar does the same.

const WORD: Readonly<Record<Sure["verdict"], { label: string; tone: "gain" | "loss" | "neutral" }>> = {
  better: { label: "Better than usual", tone: "gain" },
  usual: { label: "No better than usual", tone: "neutral" },
  worse: { label: "Worse than usual", tone: "loss" },
  too_few: { label: "Too few to tell", tone: "neutral" },
};
const pct = (v: number): string => `${String(Math.round(v * 100))}%`;

export const SureBadge = (props: { sure: Sure }): ReactNode => <Badge tone={WORD[props.sure.verdict].tone}>{WORD[props.sure.verdict].label}</Badge>;

export function SureView(props: { sure: Sure; words: string }): ReactNode {
  const { sure } = props;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="display text-figure leading-none num">{sure.share === null ? "None yet" : pct(sure.share)}</span>
        <SureBadge sure={sure} />
      </div>
      {sure.share === null || sure.low === null || sure.high === null ? null : (
        <div className="sure" role="img" aria-label={`Worked ${pct(sure.share)} of ${String(sure.times)} times, could be ${pct(sure.low)} to ${pct(sure.high)}. Any bar: ${pct(sure.usual)}.`}>
          <span className="sure-range" style={{ left: pct(sure.low), width: `${String((sure.high - sure.low) * 100)}%` }} />
          <span className="sure-usual" style={{ left: `${String(sure.usual * 100)}%` }}>
            <small>Any bar</small>
          </span>
          <span className="sure-dot" style={{ left: `${String(sure.share * 100)}%` }} />
        </div>
      )}
      <p className="max-w-prose text-text-2">{props.words}</p>
    </div>
  );
}

export function AlertRow(props: { a: MarketAlert; action?: ReactNode }): ReactNode {
  const { a } = props;
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3.5">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <b className="font-medium">{a.name}</b> <span className="text-text-2">{a.timeframe} bars</span> <SureBadge sure={a.sure} />
        </p>
        <p className="text-note text-text-2">{a.last_fired === null ? "Has not come up yet" : `Came up ${a.fired === 1 ? "once" : `${String(a.fired)} times`}, last ${barTime(a.last_fired.at)}`}</p>
      </div>
      {props.action}
    </div>
  );
}
