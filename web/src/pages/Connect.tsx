import { useState, type FormEvent, type ReactNode } from "react";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { Button, Section } from "../components/ui.js";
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

function CopyBlock(props: { label: string; text: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard.writeText(props.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <div className="relative">
      <pre className="max-h-64 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[12px] leading-[18px]" tabIndex={0} aria-label={props.label}>
        {props.text}
      </pre>
      <div className="absolute top-2 right-2">
        <Button kind="secondary" icon={copied ? Check : Copy} onClick={copy} label={copied ? "Copied" : `Copy ${props.label}`}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied to the clipboard." : ""}
      </span>
    </div>
  );
}

export function useConnectPage(): { canvas: ReactNode; inspector: ReactNode } {
  const keys = useKeys();
  const shown = keys.issued?.key ?? "YOUR_API_KEY";
  return {
    canvas: (
      <div className="space-y-4 p-3 pb-16">
        <header>
          <h1 className="text-[20px] font-semibold leading-[26px]">Connect an agent</h1>
          <p className="text-text-2">
            Cognis speaks the Model Context Protocol at <code className="font-mono">{mcpUrl()}</code>. Add it to your client with an API key.
          </p>
        </header>
        <div className="grid gap-3 xl:grid-cols-3">
          {CLIENTS.map((c) => (
            <section key={c.name} aria-labelledby={`c-${c.name}`} className="min-w-0 space-y-2 rounded-[10px] border border-border bg-surface p-3">
              <h2 id={`c-${c.name}`} className="text-[15px] font-semibold">
                {c.name}
              </h2>
              <p className="text-[13px] text-text-2">
                Add to <code className="font-mono">{c.file}</code>
              </p>
              <CopyBlock label={`${c.name} config`} text={c.config(mcpUrl(), shown)} />
            </section>
          ))}
        </div>
        {keys.issued === null ? <p className="text-[13px] text-text-2">Make a key in the panel to fill it into these configs.</p> : null}
      </div>
    ),
    inspector: <KeysPanel keys={keys} />,
  };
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
            <CopyBlock label="new API key" text={issued.key} />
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
