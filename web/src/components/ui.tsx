import { useId, useState, type MouseEvent, type ReactNode } from "react";
import { AlertOctagon, ChevronDown, AlertTriangle, BarChart, BarChart2, RotateCw, TrendingDown, WifiOff, type LucideIcon } from "lucide-react";
import type { ApiError } from "../api/schemas.js";
import { arrowOf, directionOf } from "../domain/format.js";
import { SHOCK_LABEL, type ShockKind } from "../domain/runs.js";
import { router } from "../platform/router.js";

// The shared pieces every screen is built from (docs/ui-spec.md "Components"). Render only:
// props in, markup out.

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(" ");

type ButtonKind = "primary" | "secondary" | "ghost" | "destructive";

const BUTTON: Record<ButtonKind, string> = {
  primary: "bg-accent text-accent-ink hover:bg-accent-strong active:brightness-95",
  secondary: "border border-accent text-accent-text hover:bg-accent/10 active:bg-accent/20",
  ghost: "text-text hover:bg-text/8 active:bg-text/12",
  destructive: "text-loss hover:bg-loss/10 active:bg-loss/15",
};

/** Same-site links route without a reload; a modified click (new tab) is left to the browser. */
function follow(e: MouseEvent<HTMLAnchorElement>, href: string, onClick: (() => void) | undefined): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (onClick !== undefined) {
    e.preventDefault();
    onClick();
    return;
  }
  if (href.startsWith("/")) {
    e.preventDefault();
    router.go(href);
  }
}

export function Button(props: {
  kind?: ButtonKind;
  size?: "app" | "large";
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  busy?: boolean;
  type?: "button" | "submit";
  icon?: LucideIcon;
  children: ReactNode;
  label?: string;
}): ReactNode {
  const Icon = props.icon;
  const cls = cx(
    "inline-flex select-none items-center justify-center gap-2 rounded-full font-medium transition-[filter,background-color] duration-150 disabled:cursor-not-allowed disabled:opacity-45",
    props.size === "large" ? "h-11 px-6 text-[17px]" : "h-8 min-w-8 px-4 text-[14px]",
    BUTTON[props.kind ?? "secondary"],
  );
  const body = (
    <>
      {props.busy === true ? <RotateCw aria-hidden size={16} strokeWidth={1.75} className="animate-spin" /> : Icon === undefined ? null : <Icon aria-hidden size={16} strokeWidth={1.75} />}
      {props.children}
    </>
  );
  if (props.href !== undefined)
    return (
      <a className={cls} href={props.href} aria-label={props.label} onClick={(e) => follow(e, props.href ?? "", props.onClick)}>
        {body}
      </a>
    );
  return (
    <button type={props.type ?? "button"} className={cls} onClick={props.onClick} disabled={props.disabled === true || props.busy === true} aria-busy={props.busy === true} aria-label={props.label}>
      {body}
    </button>
  );
}

/** A 32 px square button with a 16 px icon; its name shows as a tooltip and is its accessible name. */
export function IconButton(props: { icon: LucideIcon; label: string; shortcut?: string; onClick: () => void; pressed?: boolean; disabled?: boolean }): ReactNode {
  const Icon = props.icon;
  const title = props.shortcut === undefined ? props.label : `${props.label} (${props.shortcut})`;
  return (
    <button
      type="button"
      title={title}
      aria-label={props.label}
      aria-keyshortcuts={props.shortcut}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
      className={cx(
        "inline-flex size-7 items-center justify-center rounded-md text-text transition-colors duration-150 hover:bg-text/8 active:bg-text/12 disabled:opacity-40",
        props.pressed === true && "bg-accent/15 text-accent-text",
      )}
    >
      <Icon aria-hidden size={20} strokeWidth={1.75} />
    </button>
  );
}

type BadgeTone = "neutral" | "accent" | "gain" | "loss" | "warn";
const BADGE: Record<BadgeTone, string> = {
  neutral: "bg-text/8 text-text-2",
  accent: "bg-accent/12 text-accent-text",
  gain: "bg-gain/12 text-gain",
  loss: "bg-loss/12 text-loss",
  warn: "bg-warn/12 text-warn",
};

export function Badge(props: { tone?: BadgeTone; children: ReactNode; title?: string }): ReactNode {
  return (
    <span title={props.title} className={cx("inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-medium leading-none", BADGE[props.tone ?? "neutral"])}>
      {props.children}
    </span>
  );
}

/** A signed value with its arrow: gains and losses never rely on colour alone (WCAG 1.4.1). */
export function Signed(props: { value: string; text?: string; className?: string }): ReactNode {
  const d = directionOf(props.value);
  const word = d === "up" ? "gain" : d === "down" ? "loss" : "no change";
  return (
    <span className={cx(d === "up" ? "text-gain" : d === "down" ? "text-loss" : "text-text", "num", props.className)}>
      <span aria-hidden>{arrowOf(d)} </span>
      {props.text ?? props.value}
      <span className="sr-only"> ({word})</span>
    </span>
  );
}

export function Metric(props: { label: string; children: ReactNode; hint?: string }): ReactNode {
  return (
    <div className="card p-3">
      <div className="text-[12px] font-medium leading-4 text-text-2">{props.label}</div>
      <div className="mt-1 whitespace-nowrap text-[20px] font-semibold leading-7 num">{props.children}</div>
      {props.hint === undefined ? null : <div className="mt-0.5 text-[11px] leading-[14px] text-text-2">{props.hint}</div>}
    </div>
  );
}

export function Section(props: { title: string; children: ReactNode; action?: ReactNode; id?: string }): ReactNode {
  const auto = useId();
  const id = props.id ?? auto;
  const [open, setOpen] = useState(true);
  return (
    <section aria-labelledby={id} className="border-b border-border p-3 last:border-b-0">
      <div className={cx("flex items-center justify-between gap-2", open && "mb-2")}>
        <h2 id={id} className="text-[12px] font-medium leading-4 text-text-2">
          <button type="button" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen((o) => !o)} className="-ml-1 inline-flex items-center gap-1 rounded px-1 hover:text-text">
            <ChevronDown aria-hidden size={14} strokeWidth={1.75} className={cx("transition-transform duration-150", !open && "-rotate-90")} />
            {props.title}
          </button>
        </h2>
        {props.action}
      </div>
      <div id={`${id}-body`} hidden={!open}>
        {props.children}
      </div>
    </section>
  );
}

export function Empty(props: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }): ReactNode {
  const Icon = props.icon;
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <Icon aria-hidden size={48} strokeWidth={1.25} className="text-text-2" />
      <p className="text-[15px] font-medium">{props.title}</p>
      {props.children === undefined ? null : <div className="max-w-sm text-text-2">{props.children}</div>}
      {props.action}
    </div>
  );
}

/** An error inline where it happened, with the reason, the fix and a retry. */
export function Failure(props: { error: ApiError; retry?: () => void; what?: string }): ReactNode {
  return (
    <div role="alert" className="m-3 flex items-start gap-3 rounded-[10px] border border-loss/40 bg-loss/6 p-3">
      <AlertTriangle aria-hidden size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-loss" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{props.what === undefined ? "This did not load." : `${props.what} did not load.`}</p>
        <p className="text-text-2">{props.error.message}</p>
        {props.error.fix === undefined ? null : <p className="text-text-2">{props.error.fix}</p>}
      </div>
      {props.retry === undefined ? null : (
        <Button kind="secondary" icon={RotateCw} onClick={props.retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** The page still shows the last copy, but it is not being updated. */
export function Stale(props: { error: ApiError | undefined }): ReactNode {
  if (props.error === undefined) return null;
  return (
    <p role="alert" className="flex items-center gap-2 rounded-[10px] bg-warn/12 px-3 py-2 text-warn">
      <WifiOff aria-hidden size={16} strokeWidth={1.75} className="shrink-0" />
      {props.error.message} These numbers may be out of date. Trying again.
    </p>
  );
}

export function Skeleton(props: { className: string }): ReactNode {
  return <div aria-hidden className={cx("skeleton", props.className)} />;
}

export function Loading(props: { label: string; rows?: number }): ReactNode {
  return (
    <div role="status" aria-live="polite" className="space-y-2 p-3">
      <span className="sr-only">{props.label}</span>
      {Array.from({ length: props.rows ?? 5 }, (_, i) => (
        <Skeleton key={i} className={i === 0 ? "h-8 w-2/5" : "h-14 w-full"} />
      ))}
    </div>
  );
}

export const SHOCK_ICON: Readonly<Record<ShockKind, LucideIcon>> = {
  liquidity_drain: TrendingDown,
  price_wick: BarChart,
  rug_pull: AlertOctagon,
  fake_volume: BarChart2,
  stale_feed: WifiOff,
};

/** A shock's chip: its colour, its icon and its name, so colour is never the only cue. */
export function ShockChip(props: { kind: ShockKind; suffix?: string }): ReactNode {
  const Icon = SHOCK_ICON[props.kind];
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-surface px-2 text-[12px] font-medium">
      <span aria-hidden className="inline-flex size-4 items-center justify-center rounded-full" style={{ background: `var(--shock-${props.kind})` }}>
        <Icon size={11} strokeWidth={2.25} color="#000" />
      </span>
      {SHOCK_LABEL[props.kind]}
      {props.suffix === undefined ? null : <span className="text-text-2">{props.suffix}</span>}
    </span>
  );
}

export function SimulatedBadge(): ReactNode {
  return (
    <Badge tone="accent" title="Every result here is a simulation on recorded data. No real funds move.">
      Simulated
    </Badge>
  );
}

export { cx };
