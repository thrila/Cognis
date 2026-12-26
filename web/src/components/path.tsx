import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { doneSteps, nextStep, STEP_LABEL, STEPS, type Standing, type Step } from "../domain/steps.js";
import type { PumpStep } from "../domain/venue.js";
import { Tabs } from "./controls.js";

// The five steps every strategy takes, drawn small in a list and as the tabs of its own page.

export function StepTrack(props: { standing: Standing }): ReactNode {
  const done = doneSteps(props.standing);
  const next = nextStep(props.standing);
  return (
    <ol className="track" aria-label="Progress">
      {STEPS.map((s) => (
        <li key={s} data-done={done.includes(s) ? "" : undefined} data-next={s === next && !done.includes(s) ? "" : undefined}>
          <i aria-hidden />
          <span>{STEP_LABEL[s]}</span>
          <span className="sr-only">{done.includes(s) ? ", done" : s === next ? ", next" : ""}</span>
        </li>
      ))}
    </ol>
  );
}

const PUMP_STEPS = ["build", "paper", "live"] as const;
/** The same track for a Pump.fun strategy, which has no past prices to test on. */
export function PumpTrack(props: { done: readonly PumpStep[]; next: PumpStep | null }): ReactNode {
  return (
    <ol className="track" aria-label="Progress">
      {PUMP_STEPS.map((s) => (
        <li key={s} data-done={props.done.includes(s) ? "" : undefined} data-next={s === props.next ? "" : undefined}>
          <i aria-hidden />
          <span>{STEP_LABEL[s]}</span>
          <span className="sr-only">{props.done.includes(s) ? ", done" : s === props.next ? ", next" : ""}</span>
        </li>
      ))}
    </ol>
  );
}

export function StepTabs(props: { id: string; value: Step; done: readonly Step[]; change: (s: Step) => void }): ReactNode {
  return (
    <Tabs
      label="Steps"
      id={props.id}
      value={props.value}
      change={props.change}
      items={STEPS.map((s, i) => ({
        value: s,
        label: STEP_LABEL[s],
        mark: (
          <span className="tab-mark" data-done={props.done.includes(s) ? "" : undefined} aria-hidden>
            {props.done.includes(s) ? <Check size={12} strokeWidth={3} /> : String(i + 1)}
          </span>
        ),
      }))}
    />
  );
}
