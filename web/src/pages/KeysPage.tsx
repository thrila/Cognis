import { AlertTriangle, ArrowRight, KeyRound, ShieldCheck, Wallet } from 'lucide-react';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthGate } from '@/auth/AuthGate';
import { useAuth, type ActionState } from '@/auth/AuthProvider';
import { Page } from '@/components/layout/Page';
import { usePageTitle } from '@/components/layout/ScrollManager';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { isApiKey, maskKey } from '@/lib/session';

function buildConfig(key: string): string {
  return `{
  "mcpServers": {
    "cognis": {
      "url": "https://<your-worker>/mcp",
      "headers": {
        "Authorization": "Bearer ${key}"
      }
    }
  }
}`;
}

function SessionKeyCard() {
  const auth = useAuth();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = draft.trim();
    if (!isApiKey(value)) {
      setError('A Cognis key starts with cg_ and has 48 lowercase hex characters.');
      return;
    }
    auth.setApiKey(value);
    setDraft('');
    setError(null);
  };

  return (
    <section className="card p-5 sm:p-6" aria-labelledby="session-key-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="session-key-title" className="text-headline font-semibold tracking-tight">Session key</h2>
          <p className="mt-1 text-sm text-muted">Held in this tab only. Closing the tab clears it.</p>
        </div>
        <Badge tone="neutral">{auth.apiKey === null ? 'None' : 'Active'}</Badge>
      </div>

      {auth.apiKey === null ? (
        <form onSubmit={submit} className="mt-4">
          <label htmlFor="session-key" className="text-xs font-medium text-muted">Paste an existing key</label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <input
              id="session-key"
              name="session-key"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="cg_…"
              autoComplete="off"
              spellCheck={false}
              className="h-10 min-w-0 flex-1 rounded-input border border-border bg-bg px-3 font-mono text-sm text-text placeholder:text-muted"
              aria-invalid={error !== null}
              aria-describedby={error === null ? 'session-key-hint' : 'session-key-error'}
            />
            <Button type="submit" variant="secondary" className="shrink-0">Use key</Button>
          </div>
          {error === null ? (
            <p id="session-key-hint" className="mt-2 text-xs text-muted">The key is never put in localStorage or the bundle.</p>
          ) : (
            <p id="session-key-error" className="mt-2 text-xs text-loss" role="alert">{error}</p>
          )}
        </form>
      ) : (
        <div className="mt-4">
          <div className="flex flex-col gap-2 rounded-input border border-border bg-bg p-3 sm:flex-row sm:items-center sm:justify-between">
            <code className="truncate font-mono text-sm text-text">{maskKey(auth.apiKey)}</code>
            <div className="flex shrink-0 items-center gap-2">
              <CopyButton value={auth.apiKey} label="Copy key" />
              <Button variant="ghost" size="sm" onClick={() => auth.setApiKey(null)}>Forget</Button>
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">Shown once when issued. If you lose it, create another and revoke the old one.</p>
        </div>
      )}
    </section>
  );
}

function CreateKeyCard() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionState | null>(null);

  const run = async (work: () => Promise<ActionState>): Promise<void> => {
    setBusy(true);
    setResult(null);
    setResult(await work());
    setBusy(false);
  };

  return (
    <section className="card p-5 sm:p-6" aria-labelledby="create-key-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="create-key-title" className="text-headline font-semibold tracking-tight">Create an API key</h2>
          <p className="mt-1 text-sm text-muted">One bearer key, the same on MCP and HTTP.</p>
        </div>
        <Badge tone="gain">Signed in</Badge>
      </div>

      <div className="mt-4 flex items-center gap-3 rounded-input border border-border bg-bg p-3">
        <span className="grid h-8 w-8 place-items-center rounded-full border border-border text-accent-text">
          <KeyRound aria-hidden="true" className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm text-text">{auth.identity?.label ?? 'Signed in'}</div>
          <div className="text-xs text-muted">{auth.identity?.detail ?? 'Privy account'}{auth.hasWallet ? ' · Solana wallet ready' : ' · no Solana wallet yet'}</div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => void run(auth.mintKey)} loading={busy} disabled={!auth.hasWallet}>
          {auth.apiKey === null ? 'Create key with a signed challenge' : 'Replace session key'}
        </Button>
        {auth.hasWallet ? null : (
          <Button variant="secondary" onClick={() => void run(auth.createWallet)} loading={busy} icon={<Wallet aria-hidden="true" className="h-4 w-4" />}>
            Create managed Solana wallet
          </Button>
        )}
      </div>

      <p className="mt-3 text-xs leading-5 text-muted">
        Creating a key asks your Solana wallet to sign a text challenge. Cognis never sees a private key. Email and X
        accounts get a managed wallet through Privy, so no external wallet is required.
      </p>

      {result === null ? null : (
        <div
          className={`mt-4 flex items-start gap-2 rounded-input border bg-bg p-3 text-sm ${result.ok ? 'border-gain text-gain' : 'border-warn text-warn'}`}
          role={result.ok ? 'status' : 'alert'}
          aria-live="polite"
        >
          {result.ok ? <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />}
          <div>
            <p>{result.message}</p>
            {result.ok || result.fix === undefined ? null : <p className="mt-1 text-xs text-muted">{result.fix}</p>}
          </div>
        </div>
      )}
    </section>
  );
}

function McpCard() {
  const auth = useAuth();
  const display = buildConfig('cg_...');
  const copy = buildConfig(auth.apiKey ?? 'cg_...');

  return (
    <section className="card p-5" aria-labelledby="mcp-card-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="mcp-card-title" className="text-sm font-semibold">MCP config</h2>
        <CopyButton value={copy} label={auth.apiKey === null ? 'Copy' : 'Copy with key'} />
      </div>
      <pre className="mt-3 max-h-56 overflow-auto rounded-input border border-border bg-bg p-3 font-mono text-[11px] leading-5 text-muted"><code>{display}</code></pre>
      <p className="mt-2 text-xs text-muted">The copied version inserts your session key. Treat it like a password.</p>
    </section>
  );
}

function HowToCard() {
  return (
    <section className="card p-5" aria-labelledby="howto-title">
      <h2 id="howto-title" className="text-sm font-semibold">Connect in three steps</h2>
      <ol className="mt-3 space-y-2 text-sm text-muted">
        <li>1. Create or paste a key.</li>
        <li>2. Add the config to your MCP client.</li>
        <li>3. Ask the agent for <code className="font-mono text-text">get_guide</code>.</li>
      </ol>
      <Link to="/docs#mcp" className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-accent-text hover:underline">
        Full MCP setup <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
      </Link>
    </section>
  );
}

export function KeysPage() {
  usePageTitle('API keys');
  const auth = useAuth();

  return (
    <Page>
      <div className="max-w-2xl">
        <p className="eyebrow">Agents</p>
        <h1 className="mt-2 text-title font-semibold tracking-tight">Connect an agent</h1>
        <p className="mt-3 text-sm leading-6 text-muted">
          Browsing is open. Actions that touch your data need an account, and every API call needs a key. Email, X and
          Solana wallets all work; no external wallet is required.
        </p>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-6">
          <SessionKeyCard />
          {auth.ready && auth.authenticated ? (
            <CreateKeyCard />
          ) : (
            <AuthGate title="Create a Cognis API key">
              <span className="text-xs text-muted">A session key pasted above works as soon as the Worker is reachable.</span>
            </AuthGate>
          )}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <McpCard />
          <HowToCard />
          <section className="rounded-card border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-accent-text" />
              What this key can do
            </h2>
            <p className="mt-2 text-xs leading-5 text-muted">
              Read tapes, run simulations, read reports and manage notifications for your account. It cannot move funds
              or sign a swap. Results are simulated on devnet.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge tone="accent">Simulated</Badge>
              <Badge tone="neutral">Devnet</Badge>
              <Badge tone="neutral">No funds</Badge>
            </div>
          </section>
        </aside>
      </div>
    </Page>
  );
}
