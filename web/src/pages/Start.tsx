import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { AskAgent } from "../components/agent.js";
import { AgentPanel } from "./AgentPanel.js";
import { VenueMark } from "../components/ui/VenueMark.js";
import { PageHead } from "../components/controls.js";
import { Starter } from "./Starters.js";
import { Badge, Button, cx, Failure, Loading } from "../components/ui.js";
import { LogoStack } from "../components/ui/TokenLogo.js";
import { ACCOUNTS_CLOSED, TRADED, VENUE_NAME, type Traded } from "../domain/venue.js";
import { useVenueWallet } from "../hooks/data.js";
import { useConnections, useVenues } from "../hooks/queries.js";
import { Connect, Pumpfun } from "./Venues.js";

// Setting up: which venue, on paper or with an account, and what to trade first. Three short
// questions, one on screen at a time, and paper is always the way that needs nothing.

const STAGES = ["Venue", "Account", "Strategy"] as const;
type Stage = { at: "venue" } | { at: "how"; venue: Traded } | { at: "account"; venue: Traded; open: boolean } | { at: "strategy"; venue: Traded };
const STEP: Record<Stage["at"], number> = { venue: 0, how: 1, account: 1, strategy: 2 };
const SHOWS: Record<Traded, { markets: readonly string[]; text: string }> = {
  garuda: { markets: ["BTC", "ETH", "SOL", "SPY", "GOLD", "EURUSD"], text: "Crypto, stocks, metals and currencies on a prop firm's account." },
  pumpfun: { markets: ["SOL"], text: "New Solana tokens, at live quotes." },
  phoenix: { markets: ["BTC", "ETH", "SOL", "NVDA", "SILVER", "HYPE"], text: "The Solana exchange itself. No challenge, on paper." },
};

export function StartPage(props: { venue: Traded | null }): ReactNode {
  const [stage, setStage] = useState<Stage>(props.venue === null ? { at: "venue" } : { at: "how", venue: props.venue });
  const [back, setBack] = useState(false);
  const venues = useVenues("all");
  const accounts = useConnections("all");
  const wallet = useVenueWallet();
  const go = (s: Stage, backwards = false): void => {
    setBack(backwards);
    setStage(s);
  };
  const paperOnly = (v: Traded): boolean => venues.state === "ready" && venues.data.find((x) => x.id === v)?.paper_only === true;
  const mine = (v: Traded): boolean => (v === "pumpfun" ? wallet !== null : v === "phoenix" ? false : accounts.state === "ready" && accounts.data.connections.length > 0);
  const step = STEP[stage.at];
  const title = stage.at === "venue" ? "Where do you want to trade?" : stage.at === "how" ? `How do you want to start on ${VENUE_NAME[stage.venue]}?` : stage.at === "account" ? `Your ${VENUE_NAME[stage.venue]} account` : "What should it trade?";
  return (
    <div className="screen !gap-7">
      {stage.at !== "venue" ? null : (
        <>
          <section aria-labelledby="agent-h" className="panel max-w-3xl">
            <h1 id="agent-h" className="display mb-4 text-giant leading-tight">
              Let your agent do it
            </h1>
            <AgentPanel />
          </section>
          <p className="mt-6 text-large text-text-2">Or set it up yourself</p>
        </>
      )}
      <ol className="steps !mb-0 max-w-xl" aria-label="Setting up">
        {STAGES.map((s, i) => (
          <li key={s} data-done={i < step ? "" : undefined} aria-current={i === step ? "step" : undefined}>
            {s}
          </li>
        ))}
      </ol>
      <div key={stage.at} className={cx("start-step grid gap-7", back && "is-back")}>
        <PageHead
          title={title}
          actions={
            stage.at === "venue" ? undefined : (
              <Button kind="ghost" icon={ArrowLeft} onClick={() => go(stage.at === "how" ? { at: "venue" } : { at: "how", venue: stage.venue }, true)}>
                Back
              </Button>
            )
          }
        >
          {stage.at === "strategy" ? "You can change everything about it." : "Everything starts on paper. No money moves until you say so."}
        </PageHead>
        {stage.at === "venue" ? (
          <div className="grid gap-4 md:grid-cols-3">
            {TRADED.map((v) => (
              <button key={v} type="button" className="venue-card" onClick={() => go({ at: "how", venue: v })}>
                <LogoStack symbols={SHOWS[v].markets} size={44} />
                <span className="display mt-auto flex items-center gap-3 text-giant leading-none">
                  <VenueMark venue={v} size={36} />
                  {VENUE_NAME[v]}
                </span>
                <span className="text-lead text-text-2">{SHOWS[v].text}</span>
                <ArrowRight aria-hidden className="venue-go" size={22} strokeWidth={1.6} />
                {mine(v) ? <Badge tone="gain">Connected</Badge> : null}
              </button>
            ))}
          </div>
        ) : null}
        {stage.at === "how" ? (
          <div className="grid max-w-3xl gap-3">
            <button type="button" className="pick pick-first" onClick={() => go({ at: "strategy", venue: stage.venue })}>
              <span className="block text-large font-semibold">On paper</span>
              <span className="mt-1 block text-text-2">Live prices, no account and no money. Start here if you are new.</span>
            </button>
            {stage.venue === "garuda" ? (
              <>
                <button type="button" className="pick" onClick={() => go({ at: "account", venue: "garuda", open: false })}>
                  <span className="block text-large font-semibold">I have a Garuda account</span>
                  <span className="mt-1 block text-text-2">Connect it with an API key.</span>
                </button>
                <button type="button" className="pick" onClick={() => go({ at: "account", venue: "garuda", open: true })}>
                  <span className="block text-large font-semibold">I need a Garuda account</span>
                  <span className="mt-1 block text-text-2">Open one, then come back here.</span>
                </button>
              </>
            ) : stage.venue === "phoenix" ? (
              <p className="px-1 text-text-2">Phoenix is paper only for now.</p>
            ) : paperOnly("pumpfun") ? (
              <p className="px-1 text-text-2">Trading from your own Solana wallet is not open yet.</p>
            ) : (
              <button type="button" className="pick" onClick={() => go({ at: "account", venue: "pumpfun", open: false })}>
                <span className="block text-large font-semibold">From my Solana wallet</span>
                <span className="mt-1 block text-text-2">Your SOL stays in it, and you sign every trade.</span>
              </button>
            )}
          </div>
        ) : null}
        {stage.at === "account" ? <Account stage={stage} venues={venues} accounts={accounts} next={() => go({ at: "strategy", venue: stage.venue })} /> : null}
        {stage.at === "strategy" ? (
          <>
            <AskAgent title="Have your agent write it" />
            <section aria-labelledby="own-h">
              <h2 id="own-h" className="section-h">
                Or change an example yourself
              </h2>
              <Starter at={stage.venue} />
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Account(props: { stage: { venue: Traded; open: boolean }; venues: ReturnType<typeof useVenues>; accounts: ReturnType<typeof useConnections>; next: () => void }): ReactNode {
  const { stage, venues, accounts } = props;
  if (venues.state === "loading" || accounts.state === "loading") return <Loading label="Loading" rows={4} />;
  if (venues.state === "error") return <Failure what="The venue" error={venues.error} retry={venues.retry} />;
  if (accounts.state === "error") return <Failure what="Your accounts" error={accounts.error} retry={accounts.retry} />;
  const venue = venues.data.find((v) => v.id === stage.venue);
  const onward = (
    <Button kind="secondary" size="large" icon={ArrowRight} onClick={props.next}>
      Skip, start on paper
    </Button>
  );
  if (venue === undefined) return onward;
  return (
    <div className="grid max-w-3xl justify-items-start gap-4">
      <div className="w-full">{stage.venue === "pumpfun" ? <Pumpfun paper={venue.paper_only} /> : accounts.data.ready ? <Connect venue={venue} data={accounts.data} refresh={accounts.refresh} first={stage.open ? "open" : "key"} next={props.next} /> : <p className="panel text-text-2">{ACCOUNTS_CLOSED}</p>}</div>
      {onward}
    </div>
  );
}
