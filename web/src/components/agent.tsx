import { useState, type ReactNode } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";
import { MARKS, type MarkName } from "../domain/agent-marks.js";
import { ASKS, askFor } from "../domain/agents.js";
import { Link } from "./shell.js";
import { Button, cx } from "./ui.js";

// An agent's mark, and the box for telling one what to do. Cognis has no chat of its own: the
// person's agent does the work through the same tools as these screens.

export function AgentMark(props: { name: MarkName; size?: number; className?: string }): ReactNode {
  const { size = 20 } = props;
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} className={cx("agent-mark shrink-0", props.className)} data-agent={props.name}>
      <path fill="currentColor" d={MARKS[props.name]} />
    </svg>
  );
}

export function useCopy(): { state: "no" | "yes" | "refused"; copy: (text: string) => void } {
  const [state, setState] = useState<"no" | "yes" | "refused">("no");
  const copy = (text: string): void => {
    navigator.clipboard.writeText(text).then(
      () => {
        setState("yes");
        window.setTimeout(() => setState("no"), 2_000);
      },
      () => setState("refused"),
    );
  };
  return { state, copy };
}

export function AskAgent(props: { title: string }): ReactNode {
  const [text, setText] = useState("");
  const { state, copy } = useCopy();
  const ask = text.trim() === "" ? (ASKS[0]?.text ?? "") : text;
  return (
    <section aria-labelledby="ask-h" className="ask">
      <h2 id="ask-h" className="display text-giant leading-tight">
        {props.title}
      </h2>
      <div className="ask-box">
        <textarea aria-label="What your agent should do" rows={2} value={text} placeholder={ASKS[0]?.text} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap items-center gap-3">
          <span className="mr-auto flex items-center gap-3 text-text-2">
            {(["claude", "codex", "cursor", "gemini"] as const).map((m) => (
              <AgentMark key={m} name={m} />
            ))}
          </span>
          <Link to="/app/connect" className="text-text-2 underline-offset-4 hover:text-text hover:underline">
            Connect yours
          </Link>
          <Button kind="primary" icon={state === "yes" ? Check : Copy} onClick={() => copy(askFor(ask))}>
            {state === "yes" ? "Copied. Paste it to your agent" : "Copy for my agent"}
          </Button>
        </div>
      </div>
      {state === "refused" ? (
        <p role="alert" className="text-note text-loss">
          Your browser blocked copying. Select the text and copy it yourself.
        </p>
      ) : null}
      <ul className="flex flex-wrap gap-2">
        {ASKS.map((a) => (
          <li key={a.label}>
            <button type="button" className="chip" aria-pressed={text === a.text} onClick={() => setText(a.text)}>
              {a.label}
              <ArrowRight aria-hidden size={14} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
