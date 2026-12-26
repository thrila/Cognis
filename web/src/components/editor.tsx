import { useId, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { coloured, newLine } from "../domain/strategy-file.js";

// A strategy file, edited in place: a real text box with the coloured text drawn under it. The two
// must share every measure (styles/editor.css), or the caret drifts from the letters.

/** Types text at the caret so that undo still works. */
function type(box: HTMLTextAreaElement, text: string): void {
  // The only way to add to a text box's own undo history; where it is gone, the text still lands.
  if (!document.execCommand("insertText", false, text)) {
    box.setRangeText(text, box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

export function CodeEditor(props: { value: string; change: (v: string) => void; problem: { line: number; message: string } | null; label: string }): ReactNode {
  const { value, problem } = props;
  const id = useId();
  const box = useRef<HTMLTextAreaElement | null>(null);
  const leaving = useRef(false);
  const pieces = useMemo(() => coloured(value), [value]);
  const lines = value.split("\n").length;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    const at = e.currentTarget;
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Tab" && !e.shiftKey && !leaving.current) {
      e.preventDefault();
      type(at, "    ");
    } else if (e.key === "Enter") {
      e.preventDefault();
      type(at, newLine(at.value, at.selectionStart));
    }
    // Escape, then Tab, leaves the box: a keyboard must be able to get out.
    leaving.current = e.key === "Escape";
  };
  const goTo = (line: number): void => {
    const el = box.current;
    if (el === null) return;
    const from = value.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(from, from + (value.split("\n")[line - 1]?.length ?? 0));
  };
  return (
    <>
      <div className="code">
        <div className="code-lines num" aria-hidden>
          {Array.from({ length: lines }, (_, i) => (
            <span key={i} data-bad={problem?.line === i + 1 ? "" : undefined}>
              {i + 1}
            </span>
          ))}
        </div>
        <div className="code-page">
          {problem === null ? null : <i aria-hidden className="code-bad" style={{ top: `calc(${String(problem.line - 1)} * var(--code-line) + var(--code-pad))` }} />}
          <pre aria-hidden>
            {pieces.map((p, i) => (p.tone === "plain" ? p.text : <span key={i} data-tone={p.tone}>{p.text}</span>))}
            {"\n"}
          </pre>
          <textarea
            ref={box}
            aria-label={props.label}
            aria-invalid={problem !== null}
            aria-describedby={`${id}-how${problem === null ? "" : ` ${id}-bad`}`}
            value={value}
            onChange={(e) => props.change(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            wrap="off"
          />
        </div>
      </div>
      <p id={`${id}-how`} className="sr-only">
        Tab indents. Press Escape, then Tab, to leave the editor.
      </p>
      {problem === null ? null : (
        <button type="button" id={`${id}-bad`} className="code-problem" onClick={() => goTo(problem.line)}>
          <b className="num">Line {problem.line}</b> {problem.message}
        </button>
      )}
    </>
  );
}
