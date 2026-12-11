import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { Button, Section, cx } from "../components/ui.js";
import { useKeys } from "../hooks/actions.js";

// Connect an agent (docs/ui-spec.md): one copyable config per client with the MCP URL, and
// API keys made and revoked here. A new key is shown once and never again.

const mcpUrl = (): string => `${window.location.origin}/mcp`;

const CLIENTS: readonly { name: string; file: string; config: (url: string, key: string) => string }[] = [
  {
    name: "Claude Desktop",
    file: "claude_desktop_config.json",
    config: (url, key) => JSON.stringify({ mcpServers: { cognis: { command: "npx", args: ["mcp-remote", url, "--header", `Authorization: Bearer ${key}`] } } }, null, 2),
  },
  {
    name: "Cursor",
    file: ".cursor/mcp.json",
    config: (url, key) => JSON.stringify({ mcpServers: { cognis: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
  {
    name: "OpenAI-compatible",
    file: "tools",
    config: (url, key) => JSON.stringify({ type: "mcp", server_label: "cognis", server_url: url, headers: { Authorization: `Bearer ${key}` } }, null, 2),
  },
];

function CopyButton(props: { label: string; text: string }): ReactNode {
  const [copied, setCopied] = useState<"no" | "yes" | "refused">("no");
  const copy = (): void => {
    navigator.clipboard.writeText(props.text).then(
      () => {
        setCopied("yes");
        window.setTimeout(() => setCopied("no"), 2000);
      },
      () => setCopied("refused"),
    );
  };
  return (
    <span className="inline-flex flex-col items-end">
      <Button kind={copied === "yes" ? "secondary" : "primary"} icon={copied === "yes" ? Check : Copy} onClick={copy} label={copied === "yes" ? "Copied" : `Copy ${props.label}`}>
        {copied === "yes" ? "Copied" : "Copy"}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied === "yes" ? "Copied to the clipboard." : ""}
      </span>
      {copied === "refused" ? (
        <span role="alert" className="mt-1 text-[12px] text-loss">
          Copy was blocked. Select the text and press Ctrl+C.
        </span>
      ) : null}
    </span>
  );
}

function Code(props: { label: string; text: string; title: ReactNode }): ReactNode {
  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-3 py-2">
        <span className="min-w-0 text-[13px] text-text-2">{props.title}</span>
        <CopyButton label={props.label} text={props.text} />
      </div>
      <pre className="max-h-80 overflow-auto p-4 font-mono text-[12.5px] leading-[20px]" tabIndex={0} aria-label={props.label}>
        {props.text}
      </pre>
    </div>
  );
}

function ConnectCanvas(props: { issued: string | null }): ReactNode {
  const [tab, setTab] = useState(0);
  const client = CLIENTS[tab] ?? CLIENTS[0];
  const key = props.issued ?? "YOUR_API_KEY";
  const move = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (tab + step + CLIENTS.length) % CLIENTS.length;
    setTab(next);
    document.getElementById(`client-tab-${String(next)}`)?.focus();
  };
  if (client === undefined) return null;
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 pb-16">
      <header>
        <h1 className="text-[22px] font-semibold leading-[28px] tracking-[-0.01em]">Connect an agent</h1>
        <p className="mt-1 text-text-2">
          Cognis speaks the Model Context Protocol. Point your client at <code className="rounded bg-surface-2 px-1 font-mono text-[13px]">{mcpUrl()}</code> with an API key.
        </p>
      </header>

      <ol className="grid gap-3 sm:grid-cols-3" aria-label="Steps">
        {["Make a key in the panel", "Copy the config for your client", "Restart the client and ask it to run a test"].map((t, i) => (
          <li key={t} className="flex items-start gap-2.5 rounded-[12px] border border-border bg-surface p-3 text-[13px] leading-5">
            <span aria-hidden className={cx("flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold", i === 0 && props.issued !== null ? "bg-gain text-white" : "bg-accent/12 text-accent")}>
              {i === 0 && props.issued !== null ? "✓" : String(i + 1)}
            </span>
            {t}
          </li>
        ))}
      </ol>

      <div>
        <div role="tablist" aria-label="Client" onKeyDown={move} className="inline-flex rounded-full bg-surface-2 p-1">
          {CLIENTS.map((c, i) => (
            <button
              key={c.name}
              id={`client-tab-${String(i)}`}
              type="button"
              role="tab"
              aria-selected={i === tab}
              aria-controls="client-panel"
              tabIndex={i === tab ? 0 : -1}
              onClick={() => setTab(i)}
              className={cx("h-8 rounded-full px-4 text-[13px] font-medium transition-colors duration-150", i === tab ? "bg-surface text-text shadow-[var(--shadow-card)]" : "text-text-2 hover:text-text")}
            >
              {c.name}
            </button>
          ))}
        </div>
        <div id="client-panel" role="tabpanel" aria-labelledby={`client-tab-${String(tab)}`} className="mt-3">
          <Code
            label={`${client.name} config`}
            text={client.config(mcpUrl(), key)}
            title={
              <>
                Add to <code className="font-mono">{client.file}</code>
              </>
            }
          />
        </div>
        {props.issued === null ? <p className="mt-2 text-[13px] text-text-2">The config shows YOUR_API_KEY until you make a key; then it fills in.</p> : null}
      </div>
    </div>
  );
}

export function useConnectPage(): { canvas: ReactNode; inspector: ReactNode } {
  const keys = useKeys();
  return { canvas: <ConnectCanvas issued={keys.issued?.key ?? null} />, inspector: <KeysPanel keys={keys} /> };
}

function KeysPanel(props: { keys: ReturnType<typeof useKeys> }): ReactNode {
  const { add, revoke, issued, revoked } = props.keys;
  const [label, setLabel] = useState("");
  const [revokeId, setRevokeId] = useState("");
  const make = (e: FormEvent): void => {
    e.preventDefault();
    void add.run(label);
  };
  const drop = (e: FormEvent): void => {
    e.preventDefault();
    if (window.confirm(`Revoke ${revokeId.trim()}? Agents using it stop working at once.`)) void revoke.run(revokeId);
  };
  return (
    <div className="space-y-4">
      <Section title="New key">
        <form onSubmit={make} className="space-y-2">
          <label htmlFor="key-label" className="block text-[12px] font-medium text-text-2">
            Label
          </label>
          <input id="key-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="my-agent" maxLength={40} className="h-8 w-full rounded-md border border-control-border bg-surface px-2" />
          <Button kind="primary" type="submit" icon={KeyRound} busy={add.busy}>
            Create key
          </Button>
          {add.error === null ? null : (
            <p role="alert" className="text-[13px] text-loss">
              {add.error.message} {add.error.fix ?? ""}
            </p>
          )}
        </form>
        {issued === null ? null : (
          <div className="mt-3 space-y-1" role="status">
            <p className="text-[13px] font-medium">Key {issued.id} made. Copy it now: it is not shown again.</p>
            <Code label="new API key" text={issued.key} title="Your new key" />
          </div>
        )}
      </Section>
      <Section title="Revoke a key">
        <form onSubmit={drop} className="space-y-2">
          <label htmlFor="revoke-id" className="block text-[12px] font-medium text-text-2">
            Key ID
          </label>
          <input id="revoke-id" value={revokeId} onChange={(e) => setRevokeId(e.target.value)} placeholder="key_…" className="h-8 w-full rounded-md border border-control-border bg-surface px-2 font-mono" />
          <Button kind="destructive" type="submit" icon={Trash2} busy={revoke.busy} disabled={revokeId.trim() === ""}>
            Revoke key
          </Button>
          {revoke.error === null ? null : (
            <p role="alert" className="text-[13px] text-loss">
              {revoke.error.message} {revoke.error.fix ?? ""}
            </p>
          )}
          {revoked === null ? null : (
            <p role="status" className="text-[13px]">
              Revoked {revoked}.
            </p>
          )}
        </form>
      </Section>
    </div>
  );
}
