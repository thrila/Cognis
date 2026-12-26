import type { ReactNode } from "react";
import type { Guardrails, Program } from "../api/schemas.js";
import { controlsFor, fit, type Control } from "../domain/guardrails.js";
import { SliderField } from "./controls.js";

// The guardrails as sliders. Before a start they move both ways inside the account's limits;
// on a run they only tighten, so the most each can be is what it is now (MN-GR-1).

const usd = (v: number): string => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** What a share of the account is in dollars, where the control is a loss. */
const note = (c: Control, value: number, size: number): string | undefined => {
  if (!c.key.endsWith("_bps")) return undefined;
  const dollars = usd((size * value) / 10_000);
  return c.allows === null ? dollars : `${dollars}. The account ends at ${c.show(c.allows)}.`;
};

export function GuardrailSliders(props: { program: Program; value: Guardrails; atMost?: Guardrails; change: (g: Guardrails) => void }): ReactNode {
  const { program, value, atMost } = props;
  const size = Number(program.account_size);
  return (
    <div className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
      {controlsFor(program).map((c) => {
        const max = atMost === undefined ? c.max : Math.min(c.max, atMost[c.key]);
        return <SliderField key={c.key} label={c.label} min={Math.min(c.min, max)} max={max} step={c.step} value={value[c.key]} show={c.show} note={note(c, value[c.key], size)} change={(v) => props.change(fit({ ...value, [c.key]: v }, program))} />;
      })}
    </div>
  );
}
