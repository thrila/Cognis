import { useState, type ReactNode } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { AgentMark, useCopy } from "../components/agent.js";
import { Problem } from "../components/controls.js";
import { Link } from "../components/shell.js";
import { Button } from "../components/ui.js";
import { agentKnownAs, AGENTS, ASKS, askFor, KEY_PLACEHOLDER, mcpUrl } from "../domain/agents.js";
import { ago } from "../domain/format.js";
import { useKeys } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useAgents } from "../hooks/queries.js";

// Home's agent tile: which agents are connected, how to connect one in two presses, and what to ask it.

export function AgentPanel(): ReactNode {
  const seen = useAgents("all");
  const [adding, setAdding] = useState(false);
  const known = seen.state === "ready" ? seen.data : [];
  const none = seen.state === "ready" && known.length === 0;
  // Someone setting one up is waiting to see it arrive.
  usePolling(seen, none || adding, 5_000);
  return (
    <div className="agent-panel">
      {known.length === 0 ? null : (
        <ul className="agent-seen">
          {known.slice(0, 3).map((a) => {
            const as = agentKnownAs(a.name);
            return (
              <li key={a.name} title={a.version === null ? a.name : `${a.name} ${a.version}`}>
                <AgentMark name={as.mark} size={22} />
                <b>{as.name}</b>
                <span>{ago(a.last_seen_at, Date.now())}</span>
              </li>
            );
          })}
        </ul>
      )}
      {none || adding ? <Setup /> : null}
      <Prompts />
      {known.length === 0 || adding ? null : (
        <button type="button" className="link-accent justify-self-start text-note" onClick={() => setAdding(true)}>
          Connect another
        </button>
      )}
    </div>
  );
}

function Setup(): ReactNode {
  const [id, setId] = useState(AGENTS[0]?.id ?? "");
  const { add, issued } = useKeys();
  const { state, copy } = useCopy();
  const agent = AGENTS.find((a) => a.id === id);
  if (agent === undefined) return null;
  const text = agent.text(mcpUrl(window.location.origin), issued?.key ?? KEY_PLACEHOLDER);
  return (
    <div className="grid gap-3">
      <div className="agent-picks" role="group" aria-label="Which agent do you use?">
        {AGENTS.map((a) => (
          <button key={a.id} type="button" aria-pressed={a.id === id} onClick={() => setId(a.id)}>
            <AgentMark name={a.mark} size={18} />
            {a.name}
          </button>
        ))}
      </div>
      <div className="agent-setup">
        <span className="min-w-0 flex-1 text-text-2">{agent.where}</span>
        {issued === null ? (
          <Button kind="primary" icon={KeyRound} busy={add.busy} onClick={() => void add.run(agent.id)}>
            Make setup
          </Button>
        ) : (
          <Button kind="primary" icon={state === "yes" ? Check : Copy} onClick={() => copy(text)}>
            {state === "yes" ? "Copied" : "Copy setup"}
          </Button>
        )}
      </div>
      <Problem error={add.error} />
      {state === "refused" ? (
        <p role="alert" className="text-note text-loss">
          Your browser blocked copying. <Link to="/app/connect">Open the full setup</Link> and select the text.
        </p>
      ) : null}
    </div>
  );
}

function Prompts(): ReactNode {
  const { state, copy } = useCopy();
  const [last, setLast] = useState("");
  return (
    <div className="grid gap-2">
      <h3 className="text-note text-text-2">Copy, then paste to your agent</h3>
      <ul className="agent-asks">
        {ASKS.map((a) => {
          const Icon = state === "yes" && last === a.label ? Check : Copy;
          return (
            <li key={a.label}>
              <button
                type="button"
                title={a.text}
                onClick={() => {
                  setLast(a.label);
                  copy(askFor(a.text));
                }}
              >
                <span>
                  <b>{a.label}</b>
                  <small>{a.text}</small>
                </span>
                <Icon aria-hidden size={16} />
              </button>
            </li>
          );
        })}
      </ul>
      <p role="status" className="sr-only">
        {state === "yes" ? `${last} copied` : state === "refused" ? "Your browser blocked copying" : ""}
      </p>
    </div>
  );
}
