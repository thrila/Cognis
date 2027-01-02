import type { ReactNode } from "react";
import { usePageTitle } from "../components/layout/ScrollManager";

// The privacy policy and terms that sign-in with Google asks an app to link to. Both say only
// what the code does: the tables in migrations/ are the record of what is stored.

export const LEGAL_UPDATED = "2 January 2027";

function LegalPage(props: { title: string; children: ReactNode }): ReactNode {
  usePageTitle(props.title);
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-12 text-large leading-[26px] text-muted [&_h2]:mt-10 [&_h2]:text-sum [&_h2]:font-semibold [&_h2]:text-text [&_li]:mt-2 [&_p]:mt-4 [&_ul]:mt-4 [&_ul]:list-disc [&_ul]:pl-6">
      <h1 className="text-giant font-semibold leading-[38px] tracking-[-0.015em] text-text">{props.title}</h1>
      <p className="text-note">Last updated {LEGAL_UPDATED}</p>
      {props.children}
    </div>
  );
}

export function PrivacyPage(): ReactNode {
  return (
    <LegalPage title="Privacy">
      <p>Cognis tests trading strategies and, if you ask it to, trades them on a venue you connect. It keeps only what it needs to sign you in and to keep your work.</p>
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
          <strong className="text-text">Your work.</strong> The strategies, playbooks, scenarios, runs, studies and watches you create, your Pump.fun strategies and their trades, and all their results.
        </li>
        <li>
          <strong className="text-text">Trading accounts you connect.</strong> Your Garuda API key, encrypted, with its last four characters, the challenge id and tier, and every order Cognis placed. The encrypted key is deleted when you remove the account. If you say you joined Garuda through our link, that and the date.
        </li>
        <li>
          <strong className="text-text">What you publish.</strong> If you list a strategy on the leaderboard, its title, the name you give, your description and its results are public. If you ask an author for access, they see your note.
        </li>
        <li>
          <strong className="text-text">Your profile.</strong> The name, handle, bio, picture and preferences you add. It is private until you make it public. Then anyone can see your name, handle, bio, picture, and your paper runs by name with their results. Turning it private hides it again at once, though others may have kept a copy. Location and camera details are removed from your picture.
        </li>
        <li>
          <strong className="text-text">Notifications you set up.</strong> Your Telegram chat id or webhook address.
        </li>
        <li>
          <strong className="text-text">Visits.</strong> Only daily totals of page views by page, the site you came from and kind of device, with no cookie or identifier, and on a new account the site or link you first came from.
        </li>
      </ul>
      <h2>What is not</h2>
      <ul>
        <li>No email address, real name, payment details or wallet funds. Signing in with a wallet is a signed message, never a transaction.</li>
        <li>No advertising or tracking cookies. Your API key stays in your browser's storage.</li>
      </ul>
      <h2>Who sees it</h2>
      <p>Your data is not sold or shared. Live prices reach your browser straight from Phoenix, which sees your address and the markets you look at, and nothing else. When you connect Garuda, your key and orders are sent to Garuda to trade for you. Pump.fun tokens and prices come from Jupiter, which is told the token and the amount and, for a live trade only, your wallet address. Data is stored on Cloudflare, which runs Cognis and counts requests by internet address to stop abuse. When anchoring is switched on, a run's proof hash is written to Solana devnet, which is public; the hash reveals nothing about you or your strategy.</p>
      <h2>Removing it</h2>
      <p>You can revoke your API keys at any time. To have your account and its data deleted, ask the operator of this site.</p>
    </LegalPage>
  );
}

export function TermsPage(): ReactNode {
  return (
    <LegalPage title="Terms">
      <ul>
        <li>Backtests, stress runs and paper trading are simulated. If you connect a Garuda challenge and start a live evaluation, Cognis places orders in it, and you can lose the challenge and its fee.</li>
        <li>Pump.fun tokens are new, thinly traded and often go to zero. Paper results there assume a sale at the quoted price, which a real sale may not get.</li>
        <li>Guardrails reduce risk but do not remove it. Price gaps, outages and trades you place yourself can still break a program&rsquo;s limits.</li>
        <li>You are responsible for the strategies you run and for following Garuda&rsquo;s terms. Cognis is not Garuda, and earns a commission when you buy a challenge through its link.</li>
        <li>Results are not financial advice and not a promise of future returns.</li>
        <li>The service is provided as it is, without warranty. It may change, pause or lose data.</li>
        <li>Do not use it to attack, overload or get around the limits of the service, and keep your API keys secret.</li>
        <li>Market data comes from Garuda, Phoenix, CoinGecko and Jupiter, and is used under their terms.</li>
      </ul>
    </LegalPage>
  );
}
