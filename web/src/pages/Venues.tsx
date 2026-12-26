import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, ExternalLink, KeyRound, Link2, RotateCw, Trash2 } from "lucide-react";
import type { Connections, Venue, VenueAccount } from "../api/schemas.js";
import { money } from "../components/deployment.js";
import { KeptRules, ProgramTable } from "../components/programs.js";
import { Runway } from "../components/runway.js";
import { Stage } from "../components/stage.js";
import { Badge, Button, Failure, IconButton, Loading, Signed, Stale } from "../components/ui.js";
import { ago } from "../domain/format.js";
import { useConnectVenue, useDisconnectVenue, useStateSignup } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useConnections, usePrograms, useVenueAccount, useVenues } from "../hooks/queries.js";

// Venues: the accounts you trade, read from the venue, and the way from no account to a
// connected one.

type Connection = Connections["connections"][number];
const READ_EVERY_MS = 30_000;

export function VenuesPage(): ReactNode {
  const res = useConnections("all");
  const venues = useVenues("all");
  const programs = usePrograms("all");
  const mine = res.state === "ready" ? res.data.connections : [];
  return (
    <div className="screen">
      <Stage
        seed={23}
        title={mine.length === 0 ? "Bring the strategy. A venue brings the account." : "Your venue accounts"}
        actions={
          <>
            <Button kind="primary" size="large" icon={Link2} onClick={() => document.getElementById("connect")?.scrollIntoView({ behavior: "smooth" })}>
              {mine.length === 0 ? "Get connected" : "Connect another"}
            </Button>
            <Button kind="ghost" size="large" href="/app/playbooks">
              Stay on paper
            </Button>
          </>
        }
      >
        {mine.length === 0
          ? "A prop firm sells you a challenge on its own account. Pass it inside the loss limits and you get funded. Cognis trades the challenge for you and stops well before those limits."
          : "Read from each venue while this page is open. The hatched end is where the venue closes the account; the line before it is where Cognis stops."}
      </Stage>

      {mine.length === 0 ? null : (
        <ul className="grid gap-4 xl:grid-cols-2">
          {mine.map((c) => (
            <li key={c.id}>
              <AccountCard c={c} removed={res.state === "ready" ? res.refresh : () => undefined} />
            </li>
          ))}
        </ul>
      )}

      <section id="connect" aria-labelledby="connect-h" className="scroll-mt-16">
        <h2 id="connect-h" className="display mb-6 text-[28px] leading-8">
          {mine.length === 0 ? "Choose where to trade" : "Connect another account"}
        </h2>
        {res.state === "loading" || venues.state === "loading" ? <Loading label="Loading venues" rows={5} /> : null}
        {res.state === "error" ? <Failure what="Your accounts" error={res.error} retry={res.retry} /> : null}
        {venues.state === "error" ? <Failure what="The venues" error={venues.error} retry={venues.retry} /> : null}
        {res.state === "ready" && venues.state === "ready" ? <Board venues={venues.data} data={res.data} refresh={res.refresh} /> : null}
      </section>

      <section aria-labelledby="limits-h">
        <h2 id="limits-h" className="display mb-2 text-[28px] leading-8">
          What each challenge allows
        </h2>
        <p className="mb-6 max-w-2xl text-[15px] leading-6 text-text-2">Garuda&rsquo;s own rules, with the tighter ones Cognis starts you on.</p>
        {programs.state === "loading" ? <Loading label="Loading the challenges" rows={4} /> : null}
        {programs.state === "error" ? <Failure what="The challenges" error={programs.error} retry={programs.retry} /> : null}
        {programs.state === "ready" && !programs.data.current ? <KeptRules at={programs.data.as_of} /> : null}
        {programs.state === "ready" ? <ProgramTable programs={programs.data.programs} /> : null}
      </section>
    </div>
  );
}

const STATE: Record<VenueAccount["status"], { label: string; tone: "accent" | "gain" | "loss" }> = {
  active: { label: "Active", tone: "accent" },
  passed: { label: "Passed", tone: "gain" },
  breached: { label: "Ended", tone: "loss" },
};

function AccountCard(props: { c: Connection; removed: () => void }): ReactNode {
  const { c } = props;
  const res = useVenueAccount(c.id);
  usePolling(res, res.state === "ready", READ_EVERY_MS);
  const remove = useDisconnectVenue(props.removed);
  const [sure, setSure] = useState(false);
  return (
    <article className="panel h-full space-y-5" aria-label={c.label}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[17px] font-semibold">{c.label}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-text-2">
            <Badge tone={c.mode === "live" ? "warn" : "neutral"}>{c.mode === "live" ? "Live evaluation" : "Sandbox"}</Badge>
            {res.state === "ready" ? <Badge tone={STATE[res.data.status].tone}>{STATE[res.data.status].label}</Badge> : null}
            <span className="num">{c.key_hint}</span>
          </p>
        </div>
        <span className="flex gap-1">
          {res.state === "ready" ? <IconButton icon={RotateCw} label="Read it again" onClick={res.refresh} /> : null}
          <IconButton icon={Trash2} label={`Remove ${c.label}`} onClick={() => setSure(true)} />
        </span>
      </div>
      {sure ? (
        <div role="alertdialog" aria-label="Remove this account" className="flex flex-wrap items-center gap-2 rounded-[12px] bg-surface-2 p-3">
          <span className="mr-auto">Remove it and delete its key here? Your account at the venue stays.</span>
          <Button kind="destructive" busy={remove.busy} onClick={() => void remove.run(c.id)}>
            Remove
          </Button>
          <Button kind="ghost" onClick={() => setSure(false)}>
            Keep it
          </Button>
        </div>
      ) : null}
      {remove.error === null ? null : (
        <p role="alert" className="text-loss">
          {remove.error.message}
          {remove.error.fix === undefined ? "" : `. ${remove.error.fix}`}
        </p>
      )}
      {res.state === "loading" ? <Loading label="Reading the account" rows={3} /> : null}
      {res.state === "error" ? <Failure what="This account" error={res.error} retry={res.retry} /> : null}
      {res.state === "ready" ? (
        <>
          <Stale error={res.stale} />
          <Reading a={res.data} />
        </>
      ) : null}
    </article>
  );
}

function Reading(props: { a: VenueAccount }): ReactNode {
  const { a } = props;
  const today = (Number(a.equity) - Number(a.start_of_day)).toFixed(2);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <p>
          <span className="block text-[13px] text-text-2">Equity, {a.program}</span>
          <span className="display block text-[38px] leading-none">{money(a.equity)}</span>
        </p>
        <p className="text-right">
          <span className="block text-[13px] text-text-2">Today</span>
          <Signed value={today} text={money(today)} className="text-[17px]" />
        </p>
      </div>
      {a.floors === null ? null : <Runway end={Number(a.floors.program_drawdown)} stop={Number(a.floors.drawdown)} start={Number(a.starting)} target={Number(a.floors.target)} equity={Number(a.equity)} />}
      {a.daily_locked ? <p className="text-warn">The venue has locked this account for today: its daily loss limit was reached.</p> : null}
      {a.positions.length === 0 ? (
        <p className="text-text-2">No open positions.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {a.positions.map((p, i) => (
            <li key={`${p.symbol}-${String(i)}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
              <span className="font-medium">
                {p.side === "long" ? "Long" : "Short"} <span className="num">{p.size}</span> {p.symbol}
              </span>
              <span className="text-text-2">
                in at <span className="num">${p.entry}</span>, now <span className="num">${p.mark}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[13px] text-text-2">
        Your day stops at {a.floors === null ? "the venue's limit" : money(a.floors.daily)}. Read {ago(a.read_at, Date.now())}.
      </p>
    </>
  );
}

function Board(props: { venues: readonly Venue[]; data: Connections; refresh: () => void }): ReactNode {
  const live = props.venues.find((v) => v.status === "live");
  return (
    <div className="board">
      <ul className="board-list">
        {props.venues.map((v) => (
          <li key={v.id} data-soon={v.status === "soon" ? "" : undefined}>
            <h3 className="display">{v.name}</h3>
            {v.status === "live" ? <Badge tone="accent">Live</Badge> : <span className="text-[13px] text-text-2">Coming soon</span>}
            <p className="text-text-2">
              {v.kind}. {v.trades}.
            </p>
          </li>
        ))}
      </ul>
      {live === undefined ? null : props.data.ready ? <Connect venue={live} data={props.data} refresh={props.refresh} /> : <p className="panel text-text-2">Connecting accounts is switched off on this server. Paper trading works without it.</p>}
    </div>
  );
}

const STEPS = ["Account", "Key", "Connected"] as const;
type Step = "ask" | "open" | "key" | "done";
const AT: Record<Step, number> = { ask: 0, open: 0, key: 1, done: 2 };

/** One venue, from "do you have an account?" to its first reading. */
function Connect(props: { venue: Venue; data: Connections; refresh: () => void }): ReactNode {
  const { venue, data } = props;
  const [step, setStep] = useState<Step>("ask");
  const at = AT[step];
  return (
    <div className="panel">
      <ol className="steps" aria-label={`Connecting ${venue.name}`}>
        {STEPS.map((s, i) => (
          <li key={s} data-done={i < at ? "" : undefined} aria-current={i === at ? "step" : undefined}>
            {s}
          </li>
        ))}
      </ol>
      {step === "ask" ? (
        <>
          <h3 className="display text-[24px] leading-7">Do you have a {venue.name} account?</h3>
          <p className="mt-2 max-w-lg text-[15px] leading-6 text-text-2">{venue.about}</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <button type="button" className="pick" onClick={() => setStep("open")}>
              <span className="block text-[16px] font-semibold">No, open one</span>
              <span className="mt-1 block text-text-2">Takes you to {venue.name}, then back here.</span>
            </button>
            <button type="button" className="pick" onClick={() => setStep("key")}>
              <span className="block text-[16px] font-semibold">Yes, connect it</span>
              <span className="mt-1 block text-text-2">You will need an API key from it.</span>
            </button>
          </div>
        </>
      ) : null}
      {step === "open" && venue.signup !== null ? <Open venue={venue} signup={venue.signup} data={data} refresh={props.refresh} next={() => setStep("key")} back={() => setStep("ask")} /> : null}
      {step === "key" ? <KeyForm venue={venue} data={data} back={() => setStep("ask")} open={() => setStep("open")} done={() => (props.refresh(), setStep("done"))} /> : null}
      {step === "done" ? (
        <>
          <h3 className="display text-[24px] leading-7">Connected.</h3>
          <p className="mt-2 max-w-lg text-[15px] leading-6 text-text-2">Its balance and limits are at the top of this page. Nothing trades until you start a playbook on it.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button kind="primary" size="large" icon={ArrowRight} href="/app/playbooks">
              Choose a playbook
            </Button>
            <Button kind="ghost" size="large" onClick={() => setStep("ask")}>
              Connect another
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Open(props: { venue: Venue; signup: NonNullable<Venue["signup"]>; data: Connections; refresh: () => void; next: () => void; back: () => void }): ReactNode {
  const { venue, signup, data } = props;
  const state = useStateSignup(() => {
    props.refresh();
    props.next();
  });
  // Only a link of ours is something to confirm; saying so once is enough.
  const confirm = signup.affiliate && data.signup.required && data.signup.stated_at === null;
  return (
    <>
      <h3 className="display text-[24px] leading-7">Open your {venue.name} account</h3>
      <ol className="mt-3 max-w-lg list-decimal space-y-1.5 pl-5 text-[15px] leading-6 text-text-2">
        <li>Sign up at {venue.name}. Its practice account is enough to try this.</li>
        <li>To trade for funding, buy a challenge there. The fee is yours to lose, so test on paper first.</li>
        <li>Come back here with an API key.</li>
      </ol>
      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <a href={signup.url} target="_blank" rel={signup.affiliate ? "noreferrer sponsored" : "noreferrer"} className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-6 text-[17px] font-medium text-accent-ink hover:bg-accent-strong">
          Open {venue.name} <ExternalLink aria-hidden size={18} strokeWidth={1.75} />
        </a>
        <Button size="large" busy={state.busy} onClick={() => (confirm ? void state.run() : props.next())}>
          {confirm ? "I joined with this link" : "I have an account now"}
        </Button>
        <Button kind="ghost" size="large" onClick={props.back}>
          Back
        </Button>
      </div>
      {signup.disclosure === null ? null : <p className="mt-4 max-w-lg text-[13px] leading-5 text-text-2">{signup.disclosure}</p>}
      {state.error === null ? null : (
        <p role="alert" className="mt-3 text-loss">
          {state.error.message}
        </p>
      )}
    </>
  );
}

function KeyForm(props: { venue: Venue; data: Connections; back: () => void; open: () => void; done: () => void }): ReactNode {
  const { venue, data } = props;
  const [label, setLabel] = useState("My challenge");
  const [key, setKey] = useState("");
  const [account, setAccount] = useState("");
  const connect = useConnectVenue(() => {
    setKey("");
    props.done();
  });
  const prefix = venue.key_prefix;
  const wrong = prefix !== null && key.trim() !== "" && !key.trim().startsWith(prefix.slice(0, key.trim().length)) && !key.trim().startsWith(prefix);
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void connect.run({ label: label.trim(), key: key.trim(), ...(account.trim() === "" ? {} : { account: account.trim() }) });
  };
  const needsLink = data.signup.required && data.signup.stated_at === null;
  return (
    <form onSubmit={submit} aria-labelledby="key-h">
      <h3 id="key-h" className="display text-[24px] leading-7">
        Paste a {venue.name} key
      </h3>
      <p className="mt-2 max-w-lg text-[15px] leading-6 text-text-2">Make one at {venue.name} with the read and trade scopes, for one challenge or your practice account. Cognis stores it encrypted, never shows it again, and deletes it when you remove the account.</p>
      {needsLink ? (
        <p className="mt-3 max-w-lg rounded-[12px] bg-surface-2 p-3">
          A practice account connects now. Live challenges need an account opened through Cognis&rsquo;s link, which is how Cognis is paid.{" "}
          <button type="button" className="text-accent-text underline underline-offset-2" onClick={props.open}>
            Open one
          </button>
        </p>
      ) : null}
      <div className="mt-5 grid gap-4">
        <label className="block">
          <span className="mb-1 block text-[13px] text-text-2">API key</span>
          <input id="v-key" type="password" className="field num" required autoComplete="off" placeholder={prefix ?? ""} value={key} aria-invalid={wrong} aria-describedby={wrong ? "v-key-e" : undefined} onChange={(e) => setKey(e.target.value)} />
          {wrong ? (
            <span id="v-key-e" className="mt-1 block text-[13px] text-loss">
              A {venue.name} key starts with {prefix}
            </span>
          ) : null}
        </label>
        <label className="block">
          <span className="mb-1 block text-[13px] text-text-2">Name it, for you</span>
          <input id="v-label" className="field" required maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <details>
          <summary className="cursor-pointer text-text-2 hover:text-text">My key covers my whole {venue.name} login</summary>
          <label className="mt-3 block">
            <span className="mb-1 block text-[13px] text-text-2">Challenge id to trade</span>
            <input id="v-account" className="field" autoComplete="off" value={account} onChange={(e) => setAccount(e.target.value)} />
          </label>
        </details>
      </div>
      <div className="mt-6 flex flex-wrap gap-2.5">
        <Button kind="primary" size="large" type="submit" icon={KeyRound} busy={connect.busy} disabled={wrong}>
          {connect.busy ? `Asking ${venue.name}` : "Connect and read it"}
        </Button>
        <Button kind="ghost" size="large" onClick={props.back}>
          Back
        </Button>
      </div>
      {connect.error === null ? null : (
        <p role="alert" className="mt-4 text-loss">
          {connect.error.message}
          {connect.error.fix === undefined ? "" : `. ${connect.error.fix}`}
        </p>
      )}
    </form>
  );
}
