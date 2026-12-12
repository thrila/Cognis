import type { ReactNode } from "react";
import { Logo, ThemeSwitch } from "../components/shell.js";

// The privacy policy and terms that sign-in with Google asks an app to link to. Both say only
// what the code does: the tables in migrations/ are the record of what is stored.

export const LEGAL_UPDATED = "12 December 2026";

function LegalPage(props: { title: string; children: ReactNode }): ReactNode {
  return (
    <div className="flex min-h-full flex-col bg-bg">
      <header className="glass sticky top-0 z-30 border-b border-border">
        <div className="mx-auto flex h-12 max-w-3xl items-center gap-6 px-6">
          <Logo to="/" />
          <nav aria-label="Site" className="ml-auto flex items-center gap-5 text-[13px] text-text-2">
            <ThemeSwitch />
            <a href="/app/sign-in" className="text-text hover:text-accent">
              Sign in
            </a>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-12 text-[17px] leading-[26px] text-text-2 [&_h2]:mt-10 [&_h2]:text-[21px] [&_h2]:font-semibold [&_h2]:text-text [&_li]:mt-2 [&_p]:mt-4 [&_ul]:mt-4 [&_ul]:list-disc [&_ul]:pl-6">
        <h1 className="text-[32px] font-semibold leading-[38px] tracking-[-0.015em] text-text">{props.title}</h1>
        <p className="text-[13px]">Last updated {LEGAL_UPDATED}</p>
        {props.children}
      </main>
    </div>
  );
}

export function PrivacyPage(): ReactNode {
  return (
    <LegalPage title="Privacy">
      <p>Cognis is a simulator. It keeps only what it needs to sign you in and to keep your work.</p>
      <h2>What is stored</h2>
      <ul>
        <li>
          <strong className="text-text">Your sign-in.</strong> With a Solana wallet, its public address. With GitHub, your account number and username. With Google, only your account number:
          Cognis asks Google for no email, name or photo.
        </li>
        <li>
          <strong className="text-text">API keys.</strong> Only a hash of each key, its label and when it was made or revoked. The key itself is shown to you once.
        </li>
        <li>
          <strong className="text-text">Your work.</strong> The strategies, scenarios, runs, studies and watches you create, and their results.
        </li>
        <li>
          <strong className="text-text">Notifications you set up.</strong> Your Telegram chat id or webhook address.
        </li>
      </ul>
      <h2>What is not</h2>
      <ul>
        <li>No email address, real name, payment details or wallet funds. Signing in with a wallet is a signed message, never a transaction.</li>
        <li>No advertising or tracking cookies. Your API key stays in your browser's storage.</li>
      </ul>
      <h2>Who sees it</h2>
      <p>Your data is not sold or shared. It is stored on Cloudflare, which runs Cognis. A run's proof hash is written to Solana devnet, which is public; the hash reveals nothing about you or your strategy.</p>
      <h2>Removing it</h2>
      <p>You can revoke your API keys at any time. To have your account and its data deleted, ask the operator of this site.</p>
    </LegalPage>
  );
}

export function TermsPage(): ReactNode {
  return (
    <LegalPage title="Terms">
      <ul>
        <li>Cognis simulates trades against recorded market data. No real money moves, and nothing is placed on any exchange.</li>
        <li>Results are simulations, not financial advice and not a promise of future returns.</li>
        <li>The service is provided as it is, without warranty. It may change, pause or lose data.</li>
        <li>Do not use it to attack, overload or get around the limits of the service, and keep your API keys secret.</li>
        <li>Market data comes from CoinGecko and is used under its terms.</li>
      </ul>
    </LegalPage>
  );
}
