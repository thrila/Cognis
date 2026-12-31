import { Redo2, Save, Trash2, Undo2, Zap } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Link } from "../components/shell.js";
import { Button, cx, Empty, Failure, IconButton, Loading, Section, SHOCK_ICON, ShockChip } from "../components/ui.js";
import { useSaveScenario } from "../hooks/actions.js";
import { useTapes } from "../hooks/queries.js";
import { shortAddress, tickClock } from "../domain/format.js";
import { SHOCK_COLOR, SHOCK_LABEL, type ShockKind } from "../domain/runs.js";
import { commit, historyOf, issuesOf, LIMITS, moveTo, newShock, redo, resize, SHOCK_KINDS, tickAt, toWire, undo, windowOf, type Draft, type DraftShock, type History, type Issue, type ShockField, type Span } from "../domain/scenario.js";

// Scenario builder (docs/ui-spec.md "Scenario builder"): one lane per pool of the chosen tape;
// shocks are placed by clicking a lane with a tool picked in the toolbar (keys 1–5), moved
// and resized by dragging or with the arrow keys, and edited in the inspector.

const EMPTY: Draft = { name: "", shocks: [] };

interface Drag {
  key: number;
  mode: "move" | "resize";
  x0: number;
  width: number;
  from: number;
  duration: number;
  moved: boolean;
}

export function useScenarioBuilderPage(): { canvas: ReactNode; inspector: ReactNode; toolbar: ReactNode } {
  const tapes = useTapes("all");
  const done = tapes.state === "ready" ? tapes.data.filter((t) => t.status === "done" && t.last_tick !== null && t.pools.length > 0) : [];
  const [tapeId, setTapeId] = useState<string | null>(null);
  const tape = done.find((t) => t.id === tapeId) ?? [...done].sort((a, b) => b.started_at - a.started_at)[0];
  const span: Span = useMemo(() => ({ first: 0, last: tape?.last_tick ?? 0 }), [tape?.last_tick]);

  const [history, setHistory] = useState<History<Draft>>(historyOf(EMPTY));
  const draft = history.present;
  const [tool, setTool] = useState<ShockKind>("rug_pull");
  const [selected, setSelected] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const nextKey = useRef(1);
  const save = useSaveScenario();

  const change = useCallback((f: (d: Draft) => Draft) => setHistory((h) => commit(h, f(h.present))), []);
  const update = useCallback((key: number, f: (s: DraftShock) => DraftShock) => change((d) => ({ ...d, shocks: d.shocks.map((s) => (s.key === key ? f(s) : s)) })), [change]);
  const remove = useCallback(
    (key: number) => {
      change((d) => ({ ...d, shocks: d.shocks.filter((s) => s.key !== key) }));
      setSelected(null);
    },
    [change],
  );
  const add = useCallback(
    (pool: string, tick: number) => {
      const key = nextKey.current;
      nextKey.current += 1;
      change((d) => ({ ...d, shocks: [...d.shocks, newShock(key, tool, pool, tick, span)] }));
      setSelected(key);
    },
    [change, tool, span],
  );

  // Keys: 1–5 pick a tool, Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) undo and redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        setHistory((h) => (e.shiftKey ? redo(h) : undo(h)));
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        setHistory(redo);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-5]$/.test(e.key)) {
        const k = SHOCK_KINDS[Number(e.key) - 1];
        if (k !== undefined) setTool(k);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A drag shows on screen as it moves and becomes one undo step when it ends.
  const shown = (s: DraftShock): DraftShock => {
    if (drag === null || drag.key !== s.key) return s;
    return drag.mode === "move" ? moveTo(s, drag.from, span) : resize(s, drag.duration, span);
  };
  const onChipDown = (e: ReactPointerEvent<HTMLElement>, s: DraftShock, mode: Drag["mode"]): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const lane = e.currentTarget.closest("[data-lane]");
    if (!(lane instanceof HTMLElement)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(s.key);
    setDrag({ key: s.key, mode, x0: e.clientX, width: lane.getBoundingClientRect().width, from: windowOf(s, span).from, duration: s.duration, moved: false });
  };
  const onChipMove = (e: ReactPointerEvent<HTMLElement>, s: DraftShock): void => {
    if (drag === null || drag.key !== s.key) return;
    const ticks = Math.round(((e.clientX - drag.x0) / Math.max(1, drag.width)) * (span.last - span.first + 1));
    const base = windowOf(s, span).from;
    setDrag({ ...drag, from: drag.mode === "move" ? base + ticks : drag.from, duration: drag.mode === "resize" ? s.duration + ticks : drag.duration, moved: drag.moved || ticks !== 0 });
  };
  const onChipUp = (s: DraftShock): void => {
    if (drag === null || drag.key !== s.key) return;
    if (drag.moved) update(s.key, () => shown(s));
    setDrag(null);
  };
  const onChipKey = (e: ReactKeyboardEvent<HTMLElement>, s: DraftShock): void => {
    const step = e.shiftKey ? Math.max(1, Math.round((span.last - span.first + 1) / 20)) : 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const dir = e.key === "ArrowLeft" ? -1 : 1;
      if (e.altKey && s.kind !== "rug_pull") update(s.key, (x) => resize(x, x.duration + dir * step, span));
      else update(s.key, (x) => moveTo(x, windowOf(x, span).from + dir * step, span));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(s.key);
    }
  };

  const issues = issuesOf(draft);
  const chosen = draft.shocks.find((s) => s.key === selected) ?? null;

  if (tapes.state === "loading") return { canvas: <Loading label="Loading tapes" rows={6} />, inspector: null, toolbar: null };
  if (tapes.state === "error") return { canvas: <Failure what="Tapes" error={tapes.error} retry={tapes.retry} />, inspector: null, toolbar: null };
  if (tape === undefined)
    return {
      canvas: (
        <Empty icon={Zap} title="No recorded tape yet.">
          Shocks are drawn over a recorded tape. Record one with the recorder, then come back.
        </Empty>
      ),
      inspector: null,
      toolbar: null,
    };

  const marks = [0, 0.25, 0.5, 0.75, 1].map((f) => span.first + Math.round(f * (span.last - span.first)));

  const canvas = (
    <div className="space-y-4 p-3 pb-24">
      <header className="space-y-1">
        <h1 className="text-head font-semibold leading-[26px]">New scenario</h1>
        <p className="text-text-2">
          Pick a shock in the toolbar, then click a pool's lane where it should start. Saved scenarios show up in{" "}
          <Link to="/app/runs" className="text-accent-text hover:underline">
            Start a run
          </Link>
          .
        </p>
      </header>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Name" hint={`${String(draft.name.length)} / ${String(LIMITS.name)}`}>
          {(id) => <input id={id} className={FIELD} value={draft.name} maxLength={LIMITS.name + 10} placeholder="Rug after a sudden pump" onChange={(e) => change((d) => ({ ...d, name: e.target.value }))} />}
        </Field>
        <Field label="Tape" hint={draft.shocks.length > 0 ? "Remove the shocks to pick another tape." : undefined}>
          {(id) => (
            <select id={id} className={FIELD} value={tape.id} disabled={draft.shocks.length > 0} onChange={(e) => setTapeId(e.target.value)}>
              {done.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {tickClock((t.last_tick ?? 0) + 1)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <section aria-label={`Timeline of ${tape.name}, one lane per pool`} className="card overflow-x-auto">
        <div className="min-w-[560px] p-3">
          {tape.pools.map((pool) => (
            <div key={pool} className="flex items-center gap-2 border-b border-border py-1.5 last:border-b-0">
              <div className="flex w-36 shrink-0 items-center gap-1">
                <span className="truncate font-mono text-small" title={pool}>
                  {shortAddress(pool)}
                </span>
                <button
                  type="button"
                  onClick={() => add(pool, span.first + Math.round((span.last - span.first) / 2))}
                  className="ml-auto rounded-mark px-1.5 text-small text-accent-text hover:bg-accent/10"
                  aria-label={`Add ${SHOCK_LABEL[tool]} to ${shortAddress(pool)} at the middle of the tape`}
                >
                  + Add
                </button>
              </div>
              <div
                data-lane
                className="relative h-10 flex-1 cursor-crosshair rounded-input bg-text/4"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  add(pool, tickAt(e.clientX - r.left, r.width, span));
                }}
              >
                {draft.shocks
                  .filter((s) => s.pools.includes(pool))
                  .map((raw) => {
                    const s = shown(raw);
                    const w = windowOf(s, span);
                    const len = span.last - span.first + 1;
                    const left = ((w.from - span.first) / len) * 100;
                    const width = ((w.to - w.from + 1) / len) * 100;
                    const Icon = SHOCK_ICON[s.kind];
                    const on = selected === s.key;
                    const when = s.start.at === "tick" ? `from ${tickClock(w.from)}` : `${String(s.start.delay)} ticks after the first position`;
                    return (
                      <div
                        key={s.key}
                        role="button"
                        tabIndex={0}
                        aria-pressed={on}
                        title={`${SHOCK_LABEL[s.kind]} ${when}`}
                        aria-label={`${SHOCK_LABEL[s.kind]} ${when}${s.kind === "rug_pull" ? "" : `, ${String(s.duration)} ticks`}. Arrow keys move it, Alt + arrows resize, Delete removes.`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(s.key);
                        }}
                        onKeyDown={(e) => onChipKey(e, raw)}
                        onPointerDown={(e) => onChipDown(e, raw, "move")}
                        onPointerMove={(e) => onChipMove(e, raw)}
                        onPointerUp={() => onChipUp(raw)}
                        onPointerCancel={() => setDrag(null)}
                        className={cx(
                          "absolute inset-y-1 flex min-w-6 touch-none select-none items-center gap-1 overflow-hidden rounded-input border-l-[3px] px-1.5 text-small font-medium text-text",
                          drag?.key === s.key ? "cursor-grabbing" : "cursor-grab",
                          on && "outline-2 outline-offset-1 outline-accent",
                          s.start.at === "first_position" && "border-dashed",
                        )}
                        style={{
                          left: `${String(left)}%`,
                          width: `${String(width)}%`,
                          borderLeftColor: SHOCK_COLOR[s.kind],
                          background: s.kind === "rug_pull" ? `linear-gradient(90deg, ${SHOCK_COLOR[s.kind]}55, ${SHOCK_COLOR[s.kind]}11)` : `${SHOCK_COLOR[s.kind]}33`,
                        }}
                      >
                        <Icon aria-hidden size={14} strokeWidth={1.75} className="shrink-0" />
                        <span className="truncate">{SHOCK_LABEL[s.kind]}</span>
                        {s.kind === "rug_pull" ? null : (
                          <span
                            aria-hidden
                            className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-text/15"
                            onPointerDown={(e) => {
                              const chip = e.currentTarget.parentElement;
                              if (chip === null) return;
                              e.stopPropagation();
                              const lane = chip.closest("[data-lane]");
                              if (!(lane instanceof HTMLElement)) return;
                              chip.setPointerCapture(e.pointerId);
                              setSelected(s.key);
                              setDrag({ key: s.key, mode: "resize", x0: e.clientX, width: lane.getBoundingClientRect().width, from: w.from, duration: raw.duration, moved: false });
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
          <div aria-hidden className="ml-38 flex justify-between pt-1 text-micro text-text-2 num">
            {marks.map((m, i) => (
              <span key={i}>{tickClock(m)}</span>
            ))}
          </div>
        </div>
      </section>
      <p className="text-small text-text-2">
        Drag a shock to move it and its right edge to change its length. With a shock focused: arrow keys move it (Shift for bigger steps), Alt + arrows resize it, Delete removes it. Ctrl + Z
        undoes.
      </p>
    </div>
  );

  const inspector = (
    <div>
      {chosen === null ? (
        <Section title={`Shocks (${String(draft.shocks.length)} of ${String(LIMITS.shocks)})`}>
          {draft.shocks.length === 0 ? (
            <p className="text-text-2">None yet. Click a lane to add the chosen shock.</p>
          ) : (
            <ul className="space-y-1">
              {draft.shocks.map((s, i) => (
                <li key={s.key}>
                  <button type="button" onClick={() => setSelected(s.key)} className="flex w-full items-center gap-2 rounded-input px-1 py-1 text-left hover:bg-text/4">
                    <span className="w-4 text-small text-text-2 num">{i + 1}</span>
                    <ShockChip kind={s.kind} />
                    <span className="ml-auto text-small text-text-2 num">{s.start.at === "tick" ? tickClock(s.start.tick) : "on entry"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : (
        <ShockEditor issues={issues.filter((i) => i.key === chosen.key)} shock={chosen} index={draft.shocks.indexOf(chosen)} pools={tape.pools} span={span} update={(f) => update(chosen.key, f)} remove={() => remove(chosen.key)} close={() => setSelected(null)} />
      )}
      <Section title="Before saving">
        {issues.length === 0 ? (
          <p className="text-gain">Ready to save.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-4 text-text-2">
            {issues.map((i, n) => (
              <li key={n}>
                {i.key === null ? (
                  i.message
                ) : (
                  <button type="button" className="text-left hover:underline" onClick={() => setSelected(i.key)}>
                    {i.message}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {save.error === null ? null : (
          <div role="alert" className="mt-2 rounded-input border border-loss/40 bg-loss/6 p-2 text-note">
            <p className="font-medium">Not saved: {save.error.message}</p>
            {save.error.fix === undefined ? null : <p className="text-text-2">{save.error.fix}</p>}
          </div>
        )}
      </Section>
    </div>
  );

  const toolbar = (
    <div role="toolbar" aria-label="Scenario tools" className="glass pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-tile border border-border px-2 py-1.5">
      <div role="radiogroup" aria-label="Shock to add" className="inline-flex items-center gap-0.5">
        {SHOCK_KINDS.map((k, i) => {
          const Icon = SHOCK_ICON[k];
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={tool === k}
              aria-keyshortcuts={String(i + 1)}
              title={`${SHOCK_LABEL[k]} (${String(i + 1)})`}
              onClick={() => setTool(k)}
              className={cx("inline-flex h-8 items-center gap-1.5 rounded-button px-2.5 text-small font-medium transition-colors duration-(--dur-fast)", tool === k ? "bg-accent/15 text-accent-text" : "text-text-2 hover:bg-text/8 hover:text-text")}
            >
              <span aria-hidden className="inline-flex size-4 items-center justify-center rounded-full" style={{ background: SHOCK_COLOR[k] }}>
                <Icon size={11} strokeWidth={2.25} color="#000" />
              </span>
              <span className="hidden xl:inline">{SHOCK_LABEL[k]}</span>
              <span className="text-text-2 num xl:hidden">{i + 1}</span>
            </button>
          );
        })}
      </div>
      <span aria-hidden className="mx-1 h-5 w-px bg-border" />
      <IconButton icon={Undo2} label="Undo" shortcut="Control+Z" disabled={history.past.length === 0} onClick={() => setHistory(undo)} />
      <IconButton icon={Redo2} label="Redo" shortcut="Control+Shift+Z" disabled={history.future.length === 0} onClick={() => setHistory(redo)} />
      <Button kind="primary" icon={Save} busy={save.busy} disabled={issues.length > 0} onClick={() => void save.run(toWire(draft))}>
        Save scenario
      </Button>
    </div>
  );

  return { canvas, inspector, toolbar };
}

const FIELD = "h-8 w-full min-w-48 rounded-input border border-border bg-surface px-2 text-body disabled:opacity-60";

function Field(props: { label: string; hint?: string | undefined; error?: string | undefined; children: (id: string, errorId: string | undefined) => ReactNode }): ReactNode {
  const id = useId();
  const errorId = props.error === undefined ? undefined : `${id}-error`;
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-small font-medium text-text-2">
        {props.label}
      </label>
      {props.children(id, errorId)}
      {props.error === undefined ? null : (
        <p id={errorId} className="text-small text-loss">
          {props.error}
        </p>
      )}
      {props.hint === undefined ? null : <p className="text-small text-text-2">{props.hint}</p>}
    </div>
  );
}

/** A number box that lets the text be half-typed ("", "-", "1.") and sends only real numbers. */
function NumberField(props: { label: string; unit: string; value: number; step?: number; onCommit: (v: number) => void; hint?: string; error?: string | undefined }): ReactNode {
  const [text, setText] = useState(String(props.value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(props.value));
  }, [props.value, focused]);
  return (
    <Field label={`${props.label} (${props.unit})`} hint={props.hint} error={props.error}>
      {(id, errorId) => (
        <input
          id={id}
          inputMode="decimal"
          aria-invalid={props.error !== undefined}
          aria-describedby={errorId}
          className={cx(FIELD, "min-w-0 num", props.error !== undefined && "border-loss")}
          value={text}
          step={props.step}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setText(String(props.value));
          }}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== "" && Number.isFinite(v)) props.onCommit(v);
          }}
        />
      )}
    </Field>
  );
}

function ShockEditor(props: { issues: readonly Issue[]; shock: DraftShock; index: number; pools: readonly string[]; span: Span; update: (f: (s: DraftShock) => DraftShock) => void; remove: () => void; close: () => void }): ReactNode {
  const s = props.shock;
  const span = props.span;
  // The first problem with each field, shown under it (the full list is under "Before saving").
  const err = (f: ShockField): string | undefined => props.issues.find((i) => i.field === f)?.message.replace(/^Shock \d+: /, "");
  return (
    <Section title={`Shock ${String(props.index + 1)}`} action={<Button kind="ghost" onClick={props.close}>All shocks</Button>}>
      <div className="space-y-3">
        <ShockChip kind={s.kind} />
        {s.kind === "stale_feed" ? (
          <fieldset className="space-y-1">
            <legend className="text-small font-medium text-text-2">Pools whose feed freezes</legend>
            {err("pools") === undefined ? null : <p className="text-small text-loss">{err("pools")}</p>}
            {props.pools.map((p) => (
              <label key={p} className="flex items-center gap-2 text-note">
                <input
                  type="checkbox"
                  checked={s.pools.includes(p)}
                  onChange={(e) => props.update((x) => ({ ...x, pools: e.target.checked ? [...x.pools, p] : x.pools.filter((q) => q !== p) }))}
                />
                <span className="font-mono text-small">{shortAddress(p)}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <fieldset className="space-y-1">
          <legend className="text-small font-medium text-text-2">Starts</legend>
          <label className="flex items-center gap-2 text-note">
            <input type="radio" name={`start-${String(s.key)}`} checked={s.start.at === "tick"} onChange={() => props.update((x) => ({ ...x, start: { at: "tick", tick: windowOf(x, span).from } }))} />
            At a set time
          </label>
          <label className="flex items-center gap-2 text-note">
            <input
              type="radio"
              name={`start-${String(s.key)}`}
              checked={s.start.at === "first_position"}
              onChange={() => props.update((x) => ({ ...x, start: { at: "first_position", delay: Math.max(0, windowOf(x, span).from - span.first) } }))}
            />
            When the strategy first opens a position here
          </label>
        </fieldset>
        {s.start.at === "tick" ? (
          <NumberField error={err("start")} label="Start" unit="tick" value={s.start.tick} hint={tickClock(s.start.tick)} onCommit={(v) => props.update((x) => moveTo(x, v, span))} />
        ) : (
          <NumberField error={err("start")} label="Delay after the position opens" unit="ticks" value={s.start.delay} onCommit={(v) => props.update((x) => ({ ...x, start: { at: "first_position", delay: Math.max(0, Math.round(v)) } }))} />
        )}
        {s.kind === "rug_pull" ? <p className="text-note text-text-2">A rug pull takes 98% of the quote reserve and lasts to the end of the tape.</p> : <NumberField error={err("duration")} label="Length" unit="ticks" value={s.duration} hint={tickClock(s.duration)} onCommit={(v) => props.update((x) => ({ ...x, duration: Math.round(v) }))} />}
        {s.kind === "liquidity_drain" ? (
          <>
            <NumberField error={err("drainPct")} label="Drain" unit="%" value={s.drainPct} onCommit={(v) => props.update((x) => ({ ...x, drainPct: v }))} hint="Share of both reserves removed" />
            <NumberField error={err("rampTicks")} label="Ramp" unit="ticks" value={s.rampTicks} onCommit={(v) => props.update((x) => ({ ...x, rampTicks: Math.round(v) }))} hint="Ticks to reach the full drain" />
          </>
        ) : null}
        {s.kind === "price_wick" ? (
          <>
            <NumberField error={err("movePct")} label="Move" unit="%" value={s.movePct} onCommit={(v) => props.update((x) => ({ ...x, movePct: v }))} hint="Negative falls, positive spikes" />
            <NumberField error={err("ticksDown")} label="Fall" unit="ticks" value={s.ticksDown} onCommit={(v) => props.update((x) => ({ ...x, ticksDown: Math.round(v) }))} hint="Ticks to reach the full move" />
            <NumberField error={err("recoveryPct")} label="Recovery" unit="%" value={s.recoveryPct} onCommit={(v) => props.update((x) => ({ ...x, recoveryPct: v }))} hint="How much of the move comes back by the end" />
          </>
        ) : null}
        {s.kind === "fake_volume" ? <NumberField error={err("multiplier")} label="Reported volume" unit="×" value={s.multiplier} onCommit={(v) => props.update((x) => ({ ...x, multiplier: v }))} hint="Only what the strategy sees; reserves do not change" /> : null}
        {s.kind !== "stale_feed" ? (
          <Field label="Pool">
            {(id) => (
              <select id={id} className={FIELD} value={s.pools[0] ?? ""} onChange={(e) => props.update((x) => ({ ...x, pools: [e.target.value] }))}>
                {props.pools.map((p) => (
                  <option key={p} value={p}>
                    {shortAddress(p)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        <Button kind="destructive" icon={Trash2} onClick={props.remove}>
          Remove shock
        </Button>
      </div>
    </Section>
  );
}
