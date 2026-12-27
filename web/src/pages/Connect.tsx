import { useState, type ReactNode } from "react";
import { Bot, Check, Copy, Trash2 } from "lucide-react";
import { AgentMark, AskAgent, useCopy } from "../components/agent.js";
import { PageHead, Problem } from "../components/controls.js";
import { Button, cx } from "../components/ui.js";
import { AGENTS, KEY_PLACEHOLDER, mcpUrl } from "../domain/agents.js";
import { useKeys } from "../hooks/actions.js";

// Agents: pick yours, press once, and paste. The press makes the key, so there is no key to go
// and find. It is shown in what is copied, once, and never again.

export function AgentsPage(): ReactNode {
  const [id, setId] = useState(AGENTS[0]?.id ?? "");
  const { add, revoke, issued, revoked } = useKeys();
  const [old, setOld] = useState("");
  const { state, copy } = useCopy();
  const agent = AGENTS.find((a) => a.id === id) ?? AGENTS[0];
  if (agent === undefined) return null;
  const text = agent.text(mcpUrl(window.location.origin), issued?.key ?? KEY_PLACEHOLDER);
  return (
    <div className="screen !gap-10">
      <PageHead title="Put your agent to work">It builds, tests and watches strategies here, inside the same limits as you.</PageHead>
      <section aria-labelledby="pick-h" className="grid max-w-4xl gap-4">
        <h2 id="pick-h" className="section-h !mb-0">
          Which one do you use?
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {AGENTS.map((a) => (
            <button key={a.id} type="button" className="by-market" aria-pressed={a.id === agent.id} onClick={() => setId(a.id)}>
              <AgentMark name={a.mark} size={26} />
              <span className="font-medium">{a.name}</span>
            </button>
          ))}
        </div>
        <div key={agent.id} className="code-card">
          <div className="code-bar">
            <i aria-hidden data-ok={issued === null ? undefined : ""} />
            <span className="mr-auto">{agent.where}</span>
            {issued === null ? null : (
              <Button kind="primary" icon={state === "yes" ? Check : Copy} onClick={() => copy(text)}>
                {state === "yes" ? "Copied" : "Copy"}
              </Button>
            )}
          </div>
          <pre className={cx("overflow-x-auto p-5 font-mono text-note leading-6", issued === null && "text-text-2")} tabIndex={0} aria-label={`How to connect ${agent.name}`}>
            {text}
          </pre>
          <div className="flex flex-wrap items-center gap-3 border-t border-border p-4">
            {issued === null ? (
              <>
                <Button kind="primary" size="large" busy={add.busy} onClick={() => void add.run(agent.id)}>
                  Make my key
                </Button>
                <span className="text-text-2">It is filled in above, ready to copy.</span>
              </>
            ) : (
              <p role="status">
                Copy it now: the key is not shown again. <span className="text-text-2">Its name is {issued.id}.</span>
              </p>
            )}
          </div>
        </div>
        <Problem error={add.error} />
        {state === "refused" ? (
          <p role="alert" className="text-note text-loss">
            Your browser blocked copying. Select the text and copy it yourself.
          </p>
        ) : null}
      </section>
      <AskAgent title="Then tell it what you want" />
      <section className="panel flex max-w-4xl flex-wrap items-center gap-x-5 gap-y-2" aria-labelledby="own-h">
        <Bot aria-hidden size={28} strokeWidth={1.5} className="text-accent-text" />
        <div className="min-w-0 flex-1">
          <h2 id="own-h" className="text-large font-semibold">
            An agent inside Cognis
          </h2>
          <p className="text-text-2">No setup: it watches your strategies and works on them while you are away.</p>
        </div>
        <span className="text-text-2">Coming soon</span>
      </section>
      <details className="max-w-4xl border-t border-border pt-5">
        <summary className="cursor-pointer text-text-2 hover:text-text">Turn off a key</summary>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (window.confirm(`Turn off ${old.trim()}? Agents using it stop working at once.`)) void revoke.run(old);
          }}
        >
          <label className="grid gap-1.5 text-note text-text-2">
            Key name
            <input value={old} onChange={(e) => setOld(e.target.value)} placeholder="key_…" className="h-9 w-64 rounded-input border border-control-border bg-surface px-3 font-mono text-text" />
          </label>
          <Button kind="destructive" type="submit" icon={Trash2} busy={revoke.busy} disabled={old.trim() === ""}>
            Turn off
          </Button>
          {revoked === null ? null : <p role="status">{revoked} is off.</p>}
        </form>
        <Problem error={revoke.error} />
      </details>
    </div>
  );
}
