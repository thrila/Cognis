import type { ReactNode } from "react";
import { runwayOf } from "../domain/runway.js";

// An account as a runway: the red end, the line Cognis stops at, where it started, the target,
// and how far it has got. Used wherever an account is shown.

const usd = (v: number): string => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function Runway(props: { end: number; stop: number; start: number; target: number; equity: number }): ReactNode {
  const r = runwayOf(props);
  const said = r.over === "ended" ? "at or below the level that ends it" : r.over === "passed" ? "at or past the target" : `${usd(props.equity - props.stop)} above Cognis's stop and ${usd(props.target - props.equity)} short of the target`;
  return (
    <div className="runway" role="img" aria-label={`Account at ${usd(props.equity)}: ${said}`}>
      <div className="runway-top" aria-hidden>
        <span style={{ left: `${String(r.stop)}%` }}>We stop {usd(props.stop)}</span>
        <span className="runway-end">Target {usd(props.target)}</span>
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
