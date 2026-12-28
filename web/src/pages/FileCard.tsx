import { useRef, type ReactNode } from "react";
import { Download, FolderOpen, RotateCcw } from "lucide-react";
import type { FileParam } from "../api/schemas.js";
import { SliderField, Switch } from "../components/controls.js";
import { CodeEditor } from "../components/editor.js";
import { IconButton, Skeleton } from "../components/ui.js";
import { fileName, shown, valueOf, withParam, type Draft } from "../domain/strategy-file.js";
import type { useCheck } from "../hooks/actions.js";
import { saveFile } from "../platform/files.js";

// A strategy file being edited, and its variables. The same for every venue.

export function FileCard(props: { draft: Draft; check: ReturnType<typeof useCheck>; change: (source: string) => void; said: string | null }): ReactNode {
  const { draft, check } = props;
  const bad = check.at?.valid === false ? (check.at.issues[0] ?? null) : null;
  const picked = useRef<HTMLInputElement | null>(null);
  const name = fileName(check.good?.name ?? "strategy");
  return (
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
            if (file !== undefined) void file.text().then(props.change);
          }}
        />
        <IconButton icon={FolderOpen} label="Open a .cg file" onClick={() => picked.current?.click()} />
        <IconButton icon={Download} label="Download this file" onClick={() => saveFile(name, new Blob([draft.source], { type: "text/x-python" }))} />
      </div>
      <CodeEditor label="Strategy file" value={draft.source} change={props.change} problem={bad === null ? null : { line: bad.line ?? 1, message: bad.message }} />
      {bad !== null ? null : (
        <p role="status" className="code-foot">
          {check.error !== null ? check.error.message : (props.said ?? "Reading")}
        </p>
      )}
    </section>
  );
}

export function Variables(props: { params: readonly FileParam[]; draft: Draft; change: (d: Draft) => void }): ReactNode {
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
        {props.params.map((p) => {
          const v = valueOf(draft, p);
          if (typeof v === "boolean") return <Switch key={p.name} label={p.label} on={v} change={(on) => set(p, on)} />;
          return <SliderField key={p.name} label={p.label} min={p.min ?? v} max={p.max ?? v} step={p.step ?? 1} value={v} show={shown} change={(n) => set(p, Number(shown(n)))} />;
        })}
      </div>
    </div>
  );
}

export function Reference(props: { text: string | null }): ReactNode {
  return (
    <details className="panel !py-4">
      <summary className="cursor-pointer font-medium">What a file can use</summary>
      {props.text === null ? <Skeleton className="mt-4 h-40 w-full" /> : <pre className="num mt-4 overflow-x-auto text-note leading-6 text-text-2">{props.text}</pre>}
    </details>
  );
}
