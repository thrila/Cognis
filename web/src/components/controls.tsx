import { useId, type KeyboardEvent, type ReactNode } from "react";
import type { ApiError } from "../api/schemas.js";
import { cx } from "./ui.js";

// Form and choice controls, after shadcn's patterns (Tabs, ToggleGroup, Slider, Field) on native
// elements: arrow keys, focus and screen readers come from the platform.

/** Moves along a row of tabs with the arrow keys, Home and End. */
function arrows(e: KeyboardEvent<HTMLElement>): void {
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const at = all.findIndex((b) => b === document.activeElement);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to === undefined || at < 0) return;
  e.preventDefault();
  const next = all[(to + all.length) % all.length];
  next?.focus();
  next?.click();
}

/** A few exclusive choices on one track. */
export function Segmented<T extends string>(props: { label: string; value: T; options: readonly { value: T; label: string }[]; change: (v: T) => void }): ReactNode {
  return (
    <div role="radiogroup" aria-label={props.label} className="segmented" onKeyDown={arrows}>
      {props.options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === props.value} tabIndex={o.value === props.value ? 0 : -1} onClick={() => props.change(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface TabItem<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly mark?: ReactNode;
}
export function Tabs<T extends string>(props: { label: string; id: string; value: T; items: readonly TabItem<T>[]; change: (v: T) => void }): ReactNode {
  return (
    <div role="tablist" aria-label={props.label} className="tabs" onKeyDown={arrows}>
      {props.items.map((t) => (
        <button key={t.value} type="button" role="tab" id={`${props.id}-${t.value}`} aria-selected={t.value === props.value} aria-controls={`${props.id}-panel`} tabIndex={t.value === props.value ? 0 : -1} onClick={() => props.change(t.value)}>
          {t.mark}
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** A slider with its value beside its name, and the account's own limit marked past its end. */
export function SliderField(props: { label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; note?: string | undefined; disabled?: boolean; change: (v: number) => void }): ReactNode {
  const id = useId();
  const filled = props.max <= props.min ? 100 : ((props.value - props.min) / (props.max - props.min)) * 100;
  return (
    <div className="slider">
      <label htmlFor={id}>{props.label}</label>
      <output htmlFor={id} className="num">
        {props.show(props.value)}
      </output>
      <input id={id} type="range" min={props.min} max={props.max} step={props.step} value={props.value} disabled={props.disabled === true || props.max <= props.min} aria-valuetext={props.show(props.value)} style={{ backgroundSize: `${String(filled)}% 4px, 100% 4px` }} onChange={(e) => props.change(e.target.valueAsNumber)} />
      {props.note === undefined ? null : <small>{props.note}</small>}
    </div>
  );
}

export function Switch(props: { label: string; on: boolean; change: (on: boolean) => void }): ReactNode {
  return (
    <button type="button" role="switch" aria-checked={props.on} className="switch" onClick={() => props.change(!props.on)}>
      <span>{props.label}</span>
      <i aria-hidden />
    </button>
  );
}

/** What went wrong with the thing next to it, and what to do. */
export function Problem(props: { error: ApiError | null }): ReactNode {
  const { error } = props;
  if (error === null) return null;
  return (
    <p role="alert" className="text-loss">
      {error.message.replace(/\.?$/, ".")}
      {error.fix === undefined ? "" : ` ${error.fix.charAt(0).toUpperCase()}${error.fix.slice(1).replace(/\.?$/, ".")}`}
    </p>
  );
}

/** The top of a working screen: its name, one line at most, and its one main action. */
export function PageHead(props: { title: string; children?: ReactNode; actions?: ReactNode }): ReactNode {
  return (
    <header className="page-head">
      <div className="min-w-0">
        <h1 className="display">{props.title}</h1>
        {props.children === undefined ? null : <div className="page-sub">{props.children}</div>}
      </div>
      {props.actions === undefined ? null : <div className="flex flex-wrap items-center gap-2">{props.actions}</div>}
    </header>
  );
}

/** Figures in a row: a name over a value. */
export function Facts(props: { items: readonly { label: string; value: ReactNode; hint?: string }[]; className?: string }): ReactNode {
  return (
    <dl className={cx("facts", props.className)}>
      {props.items.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd className="num">{f.value}</dd>
          {f.hint === undefined ? null : <dd className="facts-hint num">{f.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** How far along something is, with both ends in words. */
export function Meter(props: { label: string; value: number; left: ReactNode; right?: ReactNode; done?: boolean; live?: boolean }): ReactNode {
  return (
    <div className="meter" data-done={props.done === true ? "" : undefined} data-live={props.live === true ? "" : undefined}>
      <div className="meter-text">
        <span>{props.left}</span>
        <span className="num">{props.right}</span>
      </div>
      <div role="progressbar" aria-label={props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(props.value)}>
        <i style={{ clipPath: `inset(0 ${String(100 - Math.min(100, Math.max(0, props.value)))}% 0 0)` }} />
      </div>
    </div>
  );
}
