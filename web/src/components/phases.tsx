import { Check, CircleDashed, Hand, Play, X, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Phases, PhaseState, Variable } from "../api/schemas.js";
import { within } from "../domain/results.js";
import { shown } from "../domain/strategy-file.js";
import { money } from "./backtest.js";
import { Badge, cx, Signed } from "./ui.js";

// One strategy from its file to its runs, and the variables it can be tuned by.

const ICON: Readonly<Record<PhaseState, LucideIcon>> = { done: Check, now: Play, failed: X, waiting: CircleDashed, yours: Hand };
const SAID: Readonly<Record<PhaseState, string>> = { done: "Done", now: "Now", failed: "Failed", waiting: "Not yet", yours: "Yours to start" };
const NAME: Readonly<Record<string, string>> = { build: "Build", test: "Test", validate: "Validate", paper: "Paper", live: "Live" };

export function PhaseTrack(props: { phases: Phases["phases"] }): ReactNode {
  return (
    <ol className="phases">
      {props.phases.map((p) => {
        const Icon = ICON[p.state];
        return (
          <li key={p.name} data-state={p.state} aria-current={p.state === "now" ? "step" : undefined}>
            <i>
              <Icon aria-hidden size={15} strokeWidth={2.2} />
            </i>
            <b>{NAME[p.name] ?? p.name}</b>
            <span className="phase-state">{SAID[p.state]}</span>
            <span className="phase-says">{p.says}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Every variable in its range: where it is, and how far it can go. */
export function VariableSpace(props: { variables: readonly Variable[] }): ReactNode {
  if (props.variables.length === 0) return <p className="text-text-2">This file has no variables.</p>;
  return (
    <ul className="vars">
      {props.variables.map((v) => (
        <li key={v.name} className={cx(v.changed === true && "is-changed")}>
          <span className="vars-name">{v.label}</span>
          {typeof v.value === "number" && v.min !== undefined && v.max !== undefined ? (
            <span className="vars-track" role="img" aria-label={`${shown(v.value)}, between ${shown(v.min)} and ${shown(v.max)}`}>
              <small className="num">{shown(v.min)}</small>
              <i>
                <b style={{ left: `${String(within(v.value, v.min, v.max) * 100)}%` }} />
              </i>
              <small className="num">{shown(v.max)}</small>
            </span>
          ) : (
            <span />
          )}
          <span className="num font-medium">{typeof v.value === "boolean" ? (v.value ? "On" : "Off") : typeof v.value === "number" ? shown(v.value) : String(v.value)}</span>
          {v.changed === true ? <Badge tone="accent">Changed</Badge> : null}
        </li>
      ))}
    </ul>
  );
}

const RUN: Readonly<Record<string, string>> = { active: "Running", stopping: "Closing", stopped: "Stopped", passed: "Passed", breached: "Breached" };
export function PhasesView(props: { p: Phases }): ReactNode {
  const { p } = props;
  return (
    <div className="grid gap-6">
      <div>
        <h2 className="display text-sum leading-7">{p.name}</h2>
        <p className="mt-1 text-text-2">
          {p.universe.join(", ")} · {p.timeframe} bars · <span className="capitalize">{p.program}</span> limits
        </p>
      </div>
      <PhaseTrack phases={p.phases} />
      <section aria-label="Variables">
        <h3 className="mb-2 font-semibold">Variables</h3>
        <VariableSpace variables={p.variables} />
      </section>
      {p.runs.length === 0 ? null : (
        <section aria-label="Runs">
          <h3 className="mb-1 font-semibold">Runs</h3>
          <ul className="divide-y divide-border border-y border-border">
            {p.runs.slice(0, 6).map((r) => {
              const pnl = Number(r.equity) - Number(r.starting);
              return (
                <li key={r.id}>
                  <a href={`/app/desk/${r.id}`} className="flex flex-wrap items-center justify-between gap-x-4 py-2.5">
                    <span>
                      {RUN[r.status] ?? r.status} <span className="text-text-2">{r.mode}</span>
                    </span>
                    <Signed value={pnl.toFixed(2)} text={money(Math.abs(pnl).toFixed(2))} />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
