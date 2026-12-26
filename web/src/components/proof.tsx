import type { ReactNode } from "react";
import type { Readiness, Validation } from "../api/schemas.js";
import { pathOf } from "../domain/corridor.js";
import { Link } from "./shell.js";
import { Badge, cx, Signed } from "./ui.js";

// The validation loop's outcome for one playbook version: the tape and its rounds, what the
// edge supports, and the paper run that still stands between it and a live start.

const pct = (bps: number): string => `${(bps / 100).toFixed(2)}%`;
const score = (r: number): string => `${r < 0 ? "-" : "+"}${Math.abs(r).toFixed(2)}R`;
const hours = (ms: number): string => `${(ms / 3_600_000).toFixed(ms < 36_000_000 && ms % 3_600_000 !== 0 ? 1 : 0)} h`;

const BASIS: Record<Validation["result"]["sizing"]["basis"], string> = {
  none: "The tests lost money, so there is no edge to size.",
  unproven: "The edge is too small or too short to trust, so it stays at a starter size.",
  measured: "A quarter of Kelly, cut by how sure the record is, and never above your own limit.",
};

export function ProofView(props: { validation: Validation; readiness: Readiness }): ReactNode {
  const { result } = props.validation;
  const from = result.rounds[0]?.train_from ?? 0;
  const span = Math.max(1, result.to - from);
  const x = (at: number): number => ((at - from) / span) * 100;
  const most = Math.max(20, ...result.rounds.flatMap((r) => r.curve.map((c) => Math.abs(c.bps))));
  const sealX = Math.min(80, x(result.sealed_from));
  const facts: [string, ReactNode][] = [
    ["Per trade, in tests", <Signed key="e" value={String(result.test.expectancy_r)} text={score(Math.abs(result.test.expectancy_r)).slice(1)} />],
    ["Test trades", `${String(result.test.trades)}, ${String(result.test.wins)} won`],
    ["Sharpe per trade", result.test.sharpe_per_trade.toFixed(2)],
    ["Full Kelly", pct(result.sizing.full_kelly_bps)],
    ["Risk it gets", pct(result.sizing.risk_per_trade_bps)],
  ];
  return (
    <div className="mt-5 space-y-6">
      <div className="ink rounded-[16px] p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="display text-[22px] leading-7">{result.passed ? "It held up" : "It did not hold up"}</h3>
          <Badge tone={result.passed ? "gain" : "loss"}>{result.passed ? "Validated" : "Not validated"}</Badge>
        </div>
        {result.reasons.length === 0 ? null : <p className="mt-1 text-text-2">{result.reasons.join(" ")}</p>}
        <figure className="proof-tape" aria-label={`Three test rounds: ${result.rounds.map((r) => score(r.test.expectancy_r)).join(", ")}`}>
          {result.rounds.map((r, i) => (
            <div key={r.test_from} className="proof-round">
              <span className="proof-train" style={{ width: `${String(x(r.test_from))}%` }}>
                {i === 0 ? "Size" : ""}
              </span>
              <div className="proof-test" style={{ left: `${String(x(r.test_from))}%`, width: `${String(sealX / 4)}%` }}>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <line x1="0" x2="100" y1="50" y2="50" stroke="var(--border)" vectorEffect="non-scaling-stroke" />
                  <path d={pathOf(r.curve.map((c, k) => ({ x: (k / Math.max(1, r.curve.length - 1)) * 100, y: 50 - (c.bps / most) * 44 })))} fill="none" stroke={r.test.expectancy_r > 0 ? "var(--accent-line)" : "var(--loss)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
              <span className="proof-score num" style={{ left: `${String(x(r.test_from) + sealX / 4)}%` }}>
                {r.test.trades === 0 ? "no trades" : score(r.test.expectancy_r)}
              </span>
            </div>
          ))}
          <div className={cx("proof-seal", result.sealed !== null && "proof-open")} style={{ left: `${String(sealX)}%` }}>
            {result.sealed === null ? (
              <span>Still sealed</span>
            ) : (
              <span>
                Sealed piece
                <b className={cx("num", result.sealed.expectancy_r > 0 ? "text-accent-text" : "text-loss")}>{result.sealed.trades === 0 ? "no trades" : score(result.sealed.expectancy_r)}</b>
                {String(result.sealed.trades)} trades
              </span>
            )}
          </div>
        </figure>
        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 sm:grid-cols-5">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[12px] text-text-2">{k}</dt>
              <dd className="text-[15px] font-medium num">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 max-w-2xl text-[13px] text-text-2">
          {BASIS[result.sizing.basis]} R is the amount risked on a trade.
          {props.validation.times_sealed_piece_played > 1 ? ` The sealed piece has now been played ${String(props.validation.times_sealed_piece_played)} times for this playbook. Each extra look makes a pass mean less.` : ""}
        </p>
      </div>
      {props.readiness.paper === null ? null : <Forward paper={props.readiness.paper} />}
    </div>
  );
}

function Forward(props: { paper: NonNullable<Readiness["paper"]> }): ReactNode {
  const { paper } = props;
  return (
    <div>
      <h3 className="text-[15px] font-semibold">{paper.passed ? "Paper run done. It can go live." : "Next, a paper run"}</h3>
      <p className="mt-1 max-w-xl text-text-2">
        It needs {hours(paper.needs_ms)} of running time, at least one closed trade, and no loss after fees.
      </p>
      {paper.runs.length === 0 ? null : (
        <ul className="mt-3 divide-y divide-border border-y border-border">
          {paper.runs.map((r) => (
            <li key={r.deployment}>
              <Link to={`/app/desk/${r.deployment}`} className="grid gap-x-6 gap-y-2 px-2 py-3 hover:bg-surface-2 sm:grid-cols-[1.2fr_auto_auto] sm:items-center">
                <span>
                  <span className="mb-1.5 flex justify-between gap-4">
                    <span className="font-medium">{r.passed ? "Cleared" : r.waiting_for.join(" ")}</span>
                    <span className="num text-text-2">
                      {hours(Math.min(r.ran_ms, paper.needs_ms))} of {hours(paper.needs_ms)}
                    </span>
                  </span>
                  <span className="block h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <span className="block h-full rounded-full bg-accent-line" style={{ width: `${String(Math.min(100, (r.ran_ms / paper.needs_ms) * 100))}%` }} />
                  </span>
                </span>
                <span className="text-text-2">
                  <span className="num">{r.closed_trades}</span> closed, <span className="num">${r.fees}</span> fees
                </span>
                <Signed value={r.net_pnl} text={`$${r.net_pnl.replace("-", "")}`} className="text-right" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
