import type { ReactNode } from "react";
import { hasTarget, runwayOf } from "../domain/runway.js";

// An account as a runway: the red end, the line Cognis stops at, where it started, the target,
// and how far it has got. Used wherever an account is shown.

const usd = (v: number): string => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function Runway(props: { end: number; stop: number; start: number; target: number; equity: number }): ReactNode {
  const aims = hasTarget(props.start, props.target);
  // With no target the track ends as far above the start as it falls below it.
  const r = runwayOf(aims ? props : { ...props, target: Math.max(props.start * 2 - props.end, props.equity * 1.02) });
  const said = r.over === "ended" ? "at or below the level that ends it" : r.over === "passed" ? "at or past the target" : `${usd(props.equity - props.stop)} above Cognis's stop${aims ? ` and ${usd(props.target - props.equity)} short of the target` : ""}`;
  return (
    <div className="runway" role="img" aria-label={`Account at ${usd(props.equity)}: ${said}`}>
      <div className="runway-top" aria-hidden>
        <span style={{ left: `${String(r.stop)}%` }}>We stop {usd(props.stop)}</span>
        {aims ? <span className="runway-end">Target {usd(props.target)}</span> : null}
      </div>
      <div className="runway-track" aria-hidden>
        <i className="runway-red" style={{ width: `${String(r.stop)}%` }} />
        <i className="runway-got" style={{ left: `${String(r.stop)}%`, width: `${String(Math.max(0, r.equity - r.stop))}%` }} />
        <i className="runway-start" style={{ left: `${String(r.start)}%` }} />
        <i className="runway-now" data-over={r.over ?? undefined} style={{ left: `${String(r.equity)}%` }} />
      </div>
      <div className="runway-foot" aria-hidden>
        <span>Ends {usd(props.end)}</span>
        <span style={{ left: `${String(r.start)}%` }}>Start</span>
      </div>
    </div>
  );
}
