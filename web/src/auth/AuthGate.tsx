import { KeyRound, Mail, RefreshCw, ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/Button';

export function AuthGate({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const auth = useAuth();

  if (auth.unavailable) {
    return (
      <div className="card p-6 sm:p-8">
        <div className="mb-3 flex items-center gap-2 text-warn">
          <ShieldAlert aria-hidden="true" className="h-4 w-4" />
          <span className="eyebrow text-warn">Accounts unavailable</span>
        </div>
        <h2 className="text-headline font-semibold tracking-tight">Browsing still works.</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
          The account provider did not load. Public pages and a session key pasted below still work against a running
          Worker. Reloading is the only way to retry the provider in this tab.
        </p>
        <div className="mt-5">
          <Button variant="secondary" size="sm" onClick={() => window.location.reload()} icon={<RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}>
            Reload accounts
          </Button>
        </div>
        <div className="mt-6 border-t border-border pt-5">{children}</div>
      </div>
    );
  }

  if (!auth.configured) {
    return (
      <div className="card p-6 sm:p-8">
        <div className="mb-3 flex items-center gap-2 text-muted">
          <ShieldCheck aria-hidden="true" className="h-4 w-4" />
          <span className="eyebrow">Read-only build</span>
        </div>
        <h2 className="text-headline font-semibold tracking-tight">{title}</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
          Browse everything without an account. Actions stay disabled until a Privy app id is configured: add
          <code className="mx-1 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">VITE_PRIVY_APP_ID</code>
          to <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8em] text-text">web/.env</code> and restart Vite.
        </p>
        <div className="mt-5 grid gap-2 text-sm text-muted sm:grid-cols-3">
          <span className="flex items-center gap-2"><Mail aria-hidden="true" className="h-4 w-4" /> Email</span>
          <span className="flex items-center gap-2"><span aria-hidden="true" className="grid h-4 w-4 place-items-center text-xs font-semibold">X</span> X account</span>
          <span className="flex items-center gap-2"><Wallet aria-hidden="true" className="h-4 w-4" /> Solana wallet</span>
        </div>
        <div className="mt-6">{children}</div>
      </div>
    );
  }

  if (!auth.ready) {
    return (
      <div className="card p-8" aria-busy="true">
        <p className="text-sm text-muted">Checking your session…</p>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <div className="card p-6 sm:p-8">
        <div className="mb-3 flex items-center gap-2 text-muted">
          <KeyRound aria-hidden="true" className="h-4 w-4" />
          <span className="eyebrow">Account required</span>
        </div>
        <h2 className="text-headline font-semibold tracking-tight">{title}</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
          Reading stays open. Creating a key, starting a run or saving a scenario needs an account so the result belongs
          to you. No external wallet is required: email and X accounts get a managed Solana identity.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button onClick={auth.login}>Sign in with email, X or a wallet</Button>
          <span className="text-xs text-muted">Public pages never ask for this.</span>
        </div>
        <div className="mt-6 border-t border-border pt-5">{children}</div>
      </div>
    );
  }

  return <>{children}</>;
}
