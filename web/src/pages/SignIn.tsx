import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { KeyRound, Mail, Wallet, Wrench } from "lucide-react";
import { GitHubMark, GoogleMark } from "../components/brand.js";
import { Footer, Logo } from "../components/shell.js";
import { Button } from "../components/ui.js";
import { oauthStart, useOAuthReturn, usePasteKey, useDevSignIn, usePrivySignIn, useWalletSignIn } from "../hooks/actions.js";
import { usePrivyOffer, useProviders, useSignedOutBecause, useWallets } from "../hooks/data.js";
import { PRIVY_WALLET } from "../platform/privy.js";
import { onPhone, openInPhantom } from "../platform/wallet.js";

/** Development keys exist only on a local server with DEV_SIGNUP set; elsewhere the button would only fail. */
const isLocal = (): boolean => import.meta.env.DEV || ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const never = (): (() => void) => () => undefined;
/** What this browser is. The page is drawn at build time without knowing. */
const useHereIs = (ask: () => boolean): boolean => useSyncExternalStore(never, ask, () => false);

// Sign in: with GitHub or Google (shown when the server has them set up), with a Solana wallet
// (sign-in with Solana), by pasting an API key, or on a development server with a throwaway
// key. A key is kept in this browser only.

const PROVIDER: Record<string, { label: string; mark: () => ReactNode }> = {
  github: { label: "Continue with GitHub", mark: GitHubMark },
  google: { label: "Continue with Google", mark: GoogleMark },
};

/** A real link, not a routed one: the browser leaves for the provider and comes back. */
function ProviderLink(props: { provider: string }): ReactNode {
  const p = PROVIDER[props.provider];
  if (p === undefined) return null;
  const Mark = p.mark;
  return (
    <a
      href={oauthStart(props.provider)}
      className="btn btn-quiet btn-md w-full"
    >
      <Mark />
      {p.label}
    </a>
  );
}

export function SignInPage(): ReactNode {
  const local = useHereIs(isLocal);
  const phone = useHereIs(onPhone);
  const wallet = useWalletSignIn();
  const paste = usePasteKey();
  const dev = useDevSignIn();
  const [key, setKey] = useState("");
  const wallets = useWallets().filter((w) => w.name !== PRIVY_WALLET);
  const privy = usePrivySignIn();
  const { offered } = usePrivyOffer();
  const because = useSignedOutBecause();
  const returned = useOAuthReturn();
  const providers = useProviders("providers");
  const enabled = providers.state === "ready" ? providers.data.providers.filter((p) => PROVIDER[p] !== undefined) : [];

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void paste.run(key);
  };

  return (
    <div className="flex min-h-full flex-col bg-bg">
      <header className="flex h-16 items-center px-4">
        <Logo to="/" />
      </header>
      <main id="canvas" className="flex flex-1 items-start justify-center px-4 py-10 sm:items-center">
        <div className="w-full max-w-[400px] space-y-5 card p-6">
          <div>
            <h1 className="text-big font-semibold leading-[30px]">Sign in to Cognis</h1>
            <p className="mt-1 text-text-2">Your runs and keys belong to the account you sign in with.</p>
          </div>
          {because === null ? null : (
            <p role="status" className="rounded-item border border-warn/40 bg-warn/10 px-3 py-2 text-note">
              {because}
            </p>
          )}

          {returned.busy ? (
            <p role="status" className="text-note text-text-2">
              Signing you in…
            </p>
          ) : null}
          {returned.error === null ? null : (
            <p role="alert" className="text-note text-loss">
              {returned.error.message} {returned.error.fix ?? ""}
            </p>
          )}

          <div className="space-y-2">
            {providers.state === "loading" ? (
              <Button kind="primary" size="large" icon={Mail} busy>
                Continue with email, Google or X
              </Button>
            ) : null}
            {offered ? (
              <span className="grid">
              <Button kind="primary" size="large" icon={Mail} busy={privy.busy} onClick={() => void privy.run()}>
                Continue with email, Google or X
              </Button>
              </span>
            ) : null}
            {offered && privy.error === null ? <p className="text-note text-text-2">You also get a Solana wallet of your own.</p> : null}
            {privy.error === null ? null : (
              <p role="alert" className="text-note text-loss">
                {privy.error.message} {privy.error.fix ?? ""}
              </p>
            )}
            {enabled.map((p) => (
              <ProviderLink key={p} provider={p} />
            ))}
            {wallets.map((w) => (
              <button
                key={w.name}
                type="button"
                disabled={wallet.busy}
                onClick={() => void wallet.run(w.name)}
                className="btn btn-quiet btn-lg w-full !justify-start gap-3"
              >
                {w.icon === null ? <Wallet aria-hidden size={20} strokeWidth={1.75} /> : <img src={w.icon} alt="" className="size-5 rounded-mark" />}
                Continue with {w.name}
              </button>
            ))}
            {wallets.length > 0 ? (
              <p className="text-note text-text-2">{wallet.busy ? "Approve the message in your wallet. It is text, not a transaction." : "You sign a message. No transaction, no fee, no access to your funds."}</p>
            ) : phone ? (
              <a href={openInPhantom()} className="btn btn-primary btn-lg w-full">
                <Wallet aria-hidden size={18} strokeWidth={1.75} />
                Open in Phantom
              </a>
            ) : (
              <p className="text-note text-text-2">
                No Solana wallet in this browser.{" "}
                <a className="link-accent" href="https://phantom.app/download" target="_blank" rel="noreferrer">
                  Get Phantom
                </a>
                , or use a key below.
              </p>
            )}
            {wallet.error === null ? null : (
              <p role="alert" className="text-note text-loss">
                {wallet.error.message} {wallet.error.fix ?? ""}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 text-small text-text-2" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>

          <form onSubmit={submit} className="space-y-2" noValidate>
            <label htmlFor="api-key" className="block text-note font-medium">
              API key
            </label>
            <input
              id="api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="cg_…"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              aria-invalid={paste.error !== null}
              aria-describedby={paste.error === null ? "api-key-hint" : "api-key-error"}
              className="h-9 w-full rounded-input border border-control-border bg-surface px-2 font-mono text-body"
            />
            {paste.error === null ? (
              <p id="api-key-hint" className="text-small text-text-2">
                Kept in this browser only. Your agent uses the same key.
              </p>
            ) : (
              <p id="api-key-error" role="alert" className="text-note text-loss">
                {paste.error.message} {paste.error.fix ?? ""}
              </p>
            )}
            <Button type="submit" icon={KeyRound} busy={paste.busy} disabled={key.trim() === ""}>
              Sign in with key
            </Button>
          </form>

          {local ? (
            <div className="border-t border-border pt-4">
              <Button kind="ghost" icon={Wrench} busy={dev.busy} onClick={() => void dev.run()}>
                Use a development key
              </Button>
              {dev.error === null ? null : (
                <p role="alert" className="mt-1 text-note text-loss">
                  {dev.error.message} {dev.error.fix ?? ""}
                </p>
              )}
            </div>
          ) : null}
        </div>
      </main>
      <Footer />
    </div>
  );
}
