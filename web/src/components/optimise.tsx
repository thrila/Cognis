import { Settings2, Square } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { ApiError, FileParam } from "../api/schemas.js";
import { judge, says, valuesText, WHY, type Version } from "../domain/optimise.js";
import { share } from "../domain/steps.js";
import { shown } from "../domain/strategy-file.js";
import type { OptimiseRun, OverRange } from "../hooks/actions.js";
import { money, pct } from "./backtest.js";
import { Meter, Problem, Segmented, Switch } from "./controls.js";
import { SpaceView } from "./space.js";
import { LuckLine, Mini } from "./sweep.js";
import { Badge, Button, cx, Signed } from "./ui.js";

// Many versions of one strategy at once, with the ones that are only noise put aside.

export interface Setup {
  readonly over: readonly OverRange[];
  readonly tests: number;
  readonly minTrades: number;
}
export const MOST_OVER = 4;
const COUNTS = [27, 72, 144] as const;
const LEAST = [10, 20, 40] as const;
const FIRST = 12;

/** The numbers a file starts with, over all of their ranges. */
export const firstSetup = (numbers: readonly FileParam[]): Setup => ({ over: numbers.slice(0, 3).map((p) => ({ name: p.name, min: p.min ?? 0, max: p.max ?? 0 })), tests: 72, minTrades: 20 });

function Range(props: { p: FileParam; at: OverRange; disabled: boolean; change: (o: OverRange) => void }): ReactNode {
  const { p, at } = props;
  const box = (end: "min" | "max", label: string): ReactNode => (
    <input
      key={`${end}${String(at[end])}`}
      type="number"
      aria-label={`${p.label}, ${label}`}
      className="field num !w-24"
      disabled={props.disabled}
      min={p.min ?? undefined}
      max={p.max ?? undefined}
      step={p.step ?? "any"}
      defaultValue={at[end]}
      onBlur={(e) => {
        const v = e.target.valueAsNumber;
        const ok = Number.isFinite(v) && v >= (p.min ?? v) && v <= (p.max ?? v) && (end === "min" ? v <= at.max : v >= at.min);
        if (ok) props.change({ ...at, [end]: v });
        else e.target.value = String(at[end]);
      }}
    />
  );
  return (
    <li className="grid items-center gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,220px)_auto]">
      <span className="font-medium">{p.label}</span>
      <span className="flex items-center gap-2">
        {box("min", "from")} <span className="text-text-2">to</span> {box("max", "to")}
      </span>
    </li>
  );
}

export function VersionCell(props: { v: Version; most: number; axes: readonly { label: string }[]; now: boolean; use: (() => void) | null }): ReactNode {
  const { v } = props;
  const text = valuesText(props.axes, v.values);
  const Tag = props.use === null ? "div" : "button";
  return (
    <Tag {...(props.use === null ? {} : { type: "button" as const, onClick: props.use, "aria-label": `Use ${text}` })} className={cx("sweep-cell", v.noise.length > 0 && "is-noise")}>
      <span className="flex items-baseline justify-between gap-2">
        <Signed value={v.net_pnl} text={money(v.net_pnl.replace("-", ""))} className="font-medium" />
        {props.now ? <Badge>Yours</Badge> : null}
      </span>
      <Mini t={v} most={props.most} />
      <span className="text-text-2 num">
        {v.trades} trades, at worst −{pct(v.worst_drawdown_bps)}
      </span>
      <span className="grid text-small text-text-2">
        {v.values.map((x, k) => (
          <span key={k}>{valuesText([props.axes[k] ?? { label: "" }], [x])}</span>
        ))}
      </span>
      {v.noise.length === 0 ? null : <span className="text-small text-warn">{v.noise.map((n) => WHY[n]).join(". ")}</span>}
    </Tag>
  );
}

export function Optimise(props: { numbers: readonly FileParam[]; now: Readonly<Record<string, unknown>>; setup: Setup; change: (s: Setup) => void; run: OptimiseRun | null; busy: boolean; error: ApiError | null; old: boolean; blocked: boolean; start: () => void; stop: () => void; use: (values: Readonly<Record<string, number>>) => void }): ReactNode {
  const { numbers, setup, run, busy } = props;
  const [hide, setHide] = useState(true);
  const [all, setAll] = useState(false);
  const judged = useMemo(() => judge(run?.parts ?? []), [run]);
  const axes = run?.parts[0]?.axes ?? [];
  const planned = run?.parts[0]?.tests_planned ?? setup.tests;
  const done = run?.parts.length ?? 0;
  const total = run?.parts[0]?.parts ?? Math.ceil(setup.tests / 9);
  const shownOnes = hide ? judged.versions.filter((v) => v.noise.length === 0) : judged.versions;
  const visible = all ? shownOnes : shownOnes.slice(0, FIRST);
  const most = Math.max(50, ...visible.flatMap((t) => t.curve.map(Math.abs)));
  const noisy = judged.versions.length - judged.quiet;
  const out = (run?.parts ?? []).reduce((n, p) => n + p.left_out, 0);
  const why = run?.parts.find((p) => p.left_out_why !== null)?.left_out_why ?? "";
  const whole = !busy && done === total;
  if (numbers.length === 0) return <p className="text-text-2">This file has no numbers to tweak. Add one at the top, as in <code>length = param(14, min=2, max=50)</code>.</p>;
  const flip = (p: FileParam): void => {
    const on = setup.over.some((o) => o.name === p.name);
    if (on && setup.over.length === 1) return;
    props.change({ ...setup, over: on ? setup.over.filter((o) => o.name !== p.name) : [...setup.over, { name: p.name, min: p.min ?? 0, max: p.max ?? 0 }] });
  };
  return (
    <section aria-label="Optimise" className="grid gap-6">
      <div className="panel grid gap-5">
        <div className="grid gap-3">
          <h3 className="font-semibold">Tweak</h3>
          <div role="group" aria-label="Variables to tweak" className="flex flex-wrap gap-1.5">
            {numbers.map((p) => {
              const on = setup.over.some((o) => o.name === p.name);
              return (
                <button key={p.name} type="button" className="chip" aria-pressed={on} disabled={busy || (!on && setup.over.length >= MOST_OVER)} onClick={() => flip(p)}>
                  {p.label}
                </button>
              );
            })}
          </div>
          <ul className="grid gap-2">
            {setup.over.map((o) => {
              const p = numbers.find((x) => x.name === o.name);
              return p === undefined ? null : <Range key={o.name} p={p} at={o} disabled={busy} change={(next) => props.change({ ...setup, over: setup.over.map((x) => (x.name === next.name ? next : x)) })} />;
            })}
          </ul>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4 border-t border-border pt-5">
          <div className="flex flex-wrap gap-x-8 gap-y-4">
            <div className="grid gap-1.5">
              <span className="text-text-2">Backtests</span>
              <Segmented label="Backtests" value={String(setup.tests)} options={COUNTS.map((n) => ({ value: String(n), label: String(n) }))} change={(v) => props.change({ ...setup, tests: Number(v) })} />
            </div>
            <div className="grid gap-1.5">
              <span className="text-text-2">Fewest trades to trust</span>
              <Segmented label="Fewest trades to trust" value={String(setup.minTrades)} options={LEAST.map((n) => ({ value: String(n), label: String(n) }))} change={(v) => props.change({ ...setup, minTrades: Number(v) })} />
            </div>
          </div>
          {busy ? (
            <Button kind="secondary" icon={Square} onClick={props.stop}>
              Stop
            </Button>
          ) : (
            <Button kind="primary" size="large" icon={Settings2} disabled={props.blocked} onClick={props.start}>
              Optimise
            </Button>
          )}
        </div>
        {busy ? <Meter label="Backtests done" live value={share(done, total)} left={`${String(judged.versions.length)} of ${String(planned)} backtests`} /> : null}
        <Problem error={props.error} />
      </div>
      {run === null || judged.versions.length === 0 ? null : (
        <div className={cx("grid gap-5", props.old && "opacity-60")}>
          <div>
            <p role="status" className="display text-sum leading-7">
              {whole ? says(judged) : busy ? "Still testing." : `Stopped after ${String(judged.versions.length)} of ${String(planned)}.`}
            </p>
            <p className="mt-1 max-w-xl text-text-2">{noisy === 0 ? "None look like noise." : judged.quiet === 0 ? null : `${String(noisy)} look like noise.`} {props.old ? "You changed something since: run it again." : judged.beats > 0 && whole ? "Pick one, then validate it on bars none of these saw." : null}</p>
            <LuckLine tests={judged.versions.filter((v) => v.noise.length === 0)} bar={judged.bar} />
            <Switch label="Hide noisy" on={hide} change={setHide} />
          </div>
          <SpaceView versions={judged.versions} axes={axes} />
          {shownOnes.length === 0 ? (
            <p className="text-text-2">Nothing left once the noise is hidden. Try a longer period or shorter bars.</p>
          ) : (
            <ul className="sweep">
              {visible.map((v) => (
                <li key={v.n}>
                  <VersionCell v={v} most={most} axes={axes} now={v.values.every((x, k) => props.now[axes[k]?.name ?? ""] === x)} use={busy || props.old ? null : () => props.use(Object.fromEntries(axes.map((a, k) => [a.name, Number(shown(v.values[k] ?? 0))])))} />
                </li>
              ))}
            </ul>
          )}
          {out === 0 ? null : (
            <p className="text-note text-text-2">
              {out} left out, as the file refuses those values together: {why}
            </p>
          )}
          {shownOnes.length <= FIRST ? null : (
            <div>
              <Button kind="ghost" onClick={() => setAll(!all)}>
                {all ? "Show fewer" : `Show all ${String(shownOnes.length)}`}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
