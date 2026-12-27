import { useRef, type ReactNode } from "react";
import { Download, FlaskConical, FolderOpen, RotateCcw } from "lucide-react";
import type { FileInfo, FileParam } from "../api/schemas.js";
import { Segmented, SliderField, Switch } from "../components/controls.js";
import { CodeEditor } from "../components/editor.js";
import { Button, IconButton, Skeleton } from "../components/ui.js";
import { InspectPanel } from "./InspectPanel.js";
import { UniversePicker } from "./UniversePicker.js";
import { fileName, shown, TIMEFRAMES, valueOf, withParam, withTimeframe, withUniverse, type Draft } from "../domain/strategy-file.js";
import type { useCheck } from "../hooks/actions.js";
import { useLanguage } from "../hooks/queries.js";
import { saveFile } from "../platform/files.js";

// The first step: the strategy file on the left, and what can be changed without touching code on
// the right. Markets and bars are written into the file; variables are passed to it.

const MAX_UNIVERSE = 6;

export function BuildStep(props: { draft: Draft; check: ReturnType<typeof useCheck>; busy: boolean; change: (d: Draft) => void; test: () => void; guards: ReactNode }): ReactNode {
  const { draft, check } = props;
  const good = check.good;
  const bad = check.at?.valid === false ? (check.at.issues[0] ?? null) : null;
  const info = good?.file ?? null;
  // The chart keeps the last file that could be read while the next one is being typed.
  const last = useRef<Draft | null>(null);
  if (check.fresh && check.at?.valid === true) last.current = draft;
  const seen = last.current;
  const picked = useRef<HTMLInputElement | null>(null);
  const name = fileName(good?.name ?? "strategy");
  const source = (text: string): void => props.change({ ...draft, source: text });
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-label="Strategy file" className="code-card">
          <div className="code-bar">
            <i aria-hidden data-ok={bad === null ? "" : undefined} />
            <span className="num mr-auto truncate">{name}</span>
            <input
              ref={picked}
              type="file"
              accept=".cg,.py,text/x-python,text/plain"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file !== undefined) void file.text().then(source);
              }}
            />
            <IconButton icon={FolderOpen} label="Open a .cg file" onClick={() => picked.current?.click()} />
            <IconButton icon={Download} label="Download this file" onClick={() => saveFile(name, new Blob([draft.source], { type: "text/x-python" }))} />
          </div>
          <CodeEditor label="Strategy file" value={draft.source} change={source} problem={bad === null ? null : { line: bad.line ?? 1, message: bad.message }} />
          {bad !== null ? null : (
            <p role="status" className="code-foot">
              {check.error !== null ? check.error.message : info === null ? "Reading" : reads(info)}
            </p>
          )}
        </section>
        <aside className="grid gap-4 lg:sticky lg:top-16">
          <div className="panel grid gap-6">
            <div>
              <h2 className="mb-3 text-lead font-semibold">Markets</h2>
              {good === null ? <Skeleton className="h-9 w-full" /> : <UniversePicker value={good.universe} most={MAX_UNIVERSE} change={(m) => source(withUniverse(draft.source, m))} />}
            </div>
            <div>
              <h2 className="mb-3 text-lead font-semibold">Bars</h2>
              <Segmented label="Bars" value={good?.timeframe ?? ""} options={TIMEFRAMES.map((t) => ({ value: t.value, label: t.value }))} change={(t) => source(withTimeframe(draft.source, t))} />
            </div>
            {info === null || info.params.length === 0 ? null : <Variables info={info} draft={draft} change={props.change} />}
            <Button kind="primary" size="large" icon={FlaskConical} busy={props.busy} disabled={bad !== null} onClick={props.test}>
              Run the backtest
            </Button>
          </div>
        </aside>
      </div>
      {seen === null || good === null ? null : <InspectPanel draft={seen} universe={good.universe} />}
      {props.guards}
      <Reference />
    </div>
  );
}

const reads = (f: FileInfo): string => `Reads ${String(f.lookback_bars + 1)} bars. ${f.sides.length === 2 ? "Goes long and short" : f.sides[0] === "short" ? "Goes short" : "Goes long"}, risking ${String(f.risk_per_trade_pct)}% a trade.`;

function Variables(props: { info: FileInfo; draft: Draft; change: (d: Draft) => void }): ReactNode {
  const { draft } = props;
  const set = (p: FileParam, v: number | boolean): void => props.change(withParam(draft, p, v));
  const moved = Object.keys(draft.params).length;
  return (
    <div>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-lead font-semibold">Variables</h2>
        {moved === 0 ? null : <IconButton icon={RotateCcw} label="Back to the file's values" onClick={() => props.change({ ...draft, params: {} })} />}
      </div>
      <div className="grid gap-4">
        {props.info.params.map((p) => {
          const v = valueOf(draft, p);
          if (typeof v === "boolean") return <Switch key={p.name} label={p.label} on={v} change={(on) => set(p, on)} />;
          return <SliderField key={p.name} label={p.label} min={p.min ?? v} max={p.max ?? v} step={p.step ?? 1} value={v} show={shown} change={(n) => set(p, Number(shown(n)))} />;
        })}
      </div>
    </div>
  );
}

function Reference(): ReactNode {
  const lang = useLanguage("all");
  return (
    <details className="panel !py-4">
      <summary className="cursor-pointer font-medium">What a file can use</summary>
      {lang.state === "ready" ? <pre className="num mt-4 overflow-x-auto text-note leading-6 text-text-2">{lang.data.language}</pre> : <Skeleton className="mt-4 h-40 w-full" />}
    </details>
  );
}
