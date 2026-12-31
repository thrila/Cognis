import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ArrowRight, KeyRound, Mail, Wallet, Wrench } from "lucide-react";
import { GoogleMark, XMark } from "../components/brand.js";
import { Spinner } from "../components/ui/Spinner.js";
import { Footer, Logo } from "../components/shell.js";
import { Button } from "../components/ui.js";
import { useDevSignIn, useEmailSignIn, useOutsideSignIn, usePasteKey, useSignInReturn, useWalletSignIn } from "../hooks/actions.js";
import { usePrivyOffer, useProviders, useSignedOutBecause, useWallets } from "../hooks/data.js";
import { PRIVY_WALLET } from "../platform/privy.js";
import type { ApiError } from "../api/schemas.js";
import { onPhone, openInPhantom } from "../platform/wallet.js";

/** Development keys exist only on a local server with DEV_SIGNUP set; elsewhere the button would only fail. */
const isLocal = (): boolean => import.meta.env.DEV || ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
/** Privy's codes are this long. */
const CODE = 6;
const never = (): (() => void) => () => undefined;
/** What this browser is. The page is drawn at build time without knowing. */
const useHereIs = (ask: () => boolean): boolean => useSyncExternalStore(never, ask, () => false);

// Sign in: with email, Google or X through Privy, with a Solana wallet (sign-in with Solana), by pasting an API key,
// or on a development server with a throwaway key. A key is kept in this browser only.

export function SignInPage(): ReactNode {
  const local = useHereIs(isLocal);
  const phone = useHereIs(onPhone);
  const wallet = useWalletSignIn();
  const paste = usePasteKey();
  const dev = useDevSignIn();
  const [key, setKey] = useState("");
  const wallets = useWallets().filter((w) => w.name !== PRIVY_WALLET);
  const { offered } = usePrivyOffer();
  const back = useSignInReturn(offered);
  const because = useSignedOutBecause();
  const providers = useProviders("providers");

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void paste.run(key);
  };

  // Nothing to press while it finishes: a second press would start it all again (MN-PV-7).
  if (back.busy)
    return (
      <main id="canvas" className="grid min-h-full place-items-center bg-bg">
        <p role="status" className="grid justify-items-center gap-4 text-lead">
          <Spinner size={44} />
          Signing you in
        </p>
      </main>
    );

  return (
    <div className="flex min-h-full flex-col bg-bg">
      <header className="flex h-16 items-center px-4">
        <Logo to="/" />
      </header>
      <main id="canvas" className="flex flex-1 items-start justify-center px-4 py-10 sm:items-center">
        <div className="w-full max-w-[400px] space-y-5 card p-6">
          <div>
            <h1 className="text-big font-semibold leading-[30px]">Sign in to Cognis</h1>
            <p className="mt-1 text-text-2">New here? The same buttons make your account.</p>
          </div>
          {because === null ? null : (
            <p role="status" className="rounded-item border border-warn/40 bg-warn/10 px-3 py-2 text-note">
              {because}
            </p>
          )}

          <div className="space-y-2">
            {providers.state === "loading" || offered ? <Ways ready={offered} /> : null}
            {back.error === null ? null : <Said error={back.error} />}
            <div className="flex items-center gap-3 py-2 text-small text-text-2" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>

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
              <a className="btn btn-quiet btn-lg w-full" href="https://phantom.app/download" target="_blank" rel="noreferrer">
                <Wallet aria-hidden size={18} strokeWidth={1.75} />
                Get a Solana wallet
              </a>
            )}
            {wallet.error === null ? null : (
              <p role="alert" className="text-note text-loss">
                {wallet.error.message} {wallet.error.fix ?? ""}
              </p>
            )}
          </div>

          <details className="sign-key">
            <summary>Use an API key</summary>
          <form onSubmit={submit} className="space-y-2" noValidate>
            <label htmlFor="api-key" className="sr-only">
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
          </details>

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

function Said(props: { error: ApiError }): ReactNode {
  return (
    <p role="alert" className="text-note text-loss">
      {props.error.message} {props.error.fix ?? ""}
    </p>
  );
}

/** Google, X or a code by email, on our own screen. Privy does the work behind it. */
function Ways(props: { ready: boolean }): ReactNode {
  const google = useOutsideSignIn();
  const x = useOutsideSignIn();
  const mail = useEmailSignIn();
  const [address, setAddress] = useState("");
  const [digits, setDigits] = useState("");
  const busy = google.busy || x.busy || mail.send.busy || mail.code.busy || !props.ready;
  if (mail.sentTo !== null)
    return (
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void mail.code.run(digits);
        }}
      >
        <label htmlFor="code">
          Enter the code sent to <b className="font-medium break-all">{mail.sentTo}</b>
        </label>
        <input
          id="code"
          autoFocus
          className="field sign-code num"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={CODE}
          value={digits}
          disabled={mail.code.busy}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, "").slice(0, CODE);
            setDigits(next);
            // The last digit is the press.
            if (next.length === CODE && next !== digits) void mail.code.run(next);
          }}
        />
        {mail.code.busy ? (
          <p role="status" className="flex items-center gap-2 text-text-2">
            <Spinner /> Signing you in
          </p>
        ) : null}
        {mail.code.error === null ? null : <Said error={mail.code.error} />}
        <button
          type="button"
          className="link-accent justify-self-start"
          disabled={mail.code.busy}
          onClick={() => {
            setDigits("");
            mail.again();
          }}
        >
          Use another address or send a new code
        </button>
      </form>
    );
  const failed = google.error ?? x.error ?? mail.send.error;
  return (
    <div className="grid gap-3">
      <button type="button" className="btn btn-primary btn-lg w-full" disabled={busy} onClick={() => void google.run("google")}>
        {google.busy ? <Spinner /> : <GoogleMark />}
        Continue with Google
      </button>
      <button type="button" className="btn btn-quiet btn-lg w-full" disabled={busy} onClick={() => void x.run("twitter")}>
        {x.busy ? <Spinner /> : <XMark />}
        Continue with X
      </button>
      <form
        className="flex gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void mail.send.run(address);
        }}
      >
        <input className="field sign-mail" type="email" autoComplete="email" aria-label="Email" placeholder="you@email.com" value={address} onChange={(e) => setAddress(e.target.value)} />
        <Button type="submit" icon={address === "" ? Mail : ArrowRight} busy={mail.send.busy} disabled={busy || address.trim() === ""}>
          Email code
        </Button>
      </form>
      {failed === null ? null : <Said error={failed} />}
    </div>
  );
}
