import { useCallback, useState, type ReactNode } from "react";
import { BookOpen, Bot, PenLine, Play, Plus, Save, Trash2 } from "lucide-react";
import type { Scenarios } from "../api/schemas.js";
import { PageHead, Problem, Segmented, Tabs } from "../components/controls.js";
import { ComparisonGrid, EventFields, ScenarioSketch } from "../components/scenario.js";
import { Link } from "../components/shell.js";
import { Button, Failure, Loading } from "../components/ui.js";
import { Working } from "../components/working.js";
import { shortUsd } from "../domain/hunt.js";
import { draftOf, EVENT_TYPES, EVENTS, newEvent, PLAIN_BOOK, toWire, type Draft, type DraftEvent } from "../domain/market-scenario.js";
import { useComparison, useKeepScenario, useRunScenario } from "../hooks/actions.js";
import { useLanguage, useOrderBook, usePlaybooks, useScenarios } from "../hooks/queries.js";
import { ScenarioResult } from "./ScenarioResult.js";

// Scenarios: pick a strategy, pick what happens to the market, see whether it holds up. Ready-made
// ones, your own and your agent's are the same thing.

type View = "play" | "compare";
const VIEWS = [
  { value: "play", label: "Play one" },
  { value: "compare", label: "Compare" },
] as const;

interface Choice {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly mine: boolean;
  readonly draft: Draft | null;
}
const choicesOf = (s: Scenarios): Choice[] => [
  ...s.market.map((m) => ({ id: m.id, name: m.name, about: m.about, mine: false, draft: draftOf(m.spec) })),
  ...s.saved.filter((x) => x.kind === "market").map((x) => ({ id: `${x.id}@${String(x.version)}`, name: x.name, about: x.about === "" ? x.events.join(". ") : x.about, mine: true, draft: draftOf(x.spec) })),
];
interface Subject {
  readonly id: string;
  readonly name: string;
  readonly body: { playbook: string } | { draft: unknown };
}

export function ScenariosPage(props: { search: string; building: boolean }): ReactNode {
  const scenarios = useScenarios("all");
  const books = usePlaybooks("all");
  const lang = useLanguage("all");
  const [view, setView] = useState<View>("play");
  if (scenarios.state === "loading" || books.state === "loading" || lang.state === "loading") return <Loading label="Loading scenarios" rows={6} />;
  if (scenarios.state === "error") return <Failure what="Scenarios" error={scenarios.error} retry={scenarios.retry} />;
  if (books.state === "error") return <Failure what="Your strategies" error={books.error} retry={books.retry} />;
  const mine: Subject[] = books.data.map((p) => ({ id: `${p.id}@${String(p.version)}`, name: p.name, body: { playbook: `${p.id}@${String(p.version)}` } }));
  const starters: Subject[] = lang.state === "ready" ? lang.data.examples.slice(0, 1).map((e) => ({ id: `starter:${e.id}`, name: e.title, body: { draft: { source: e.source } } })) : [];
  const asked = new URLSearchParams(props.search).get("strategy");
  return (
    <div className="screen">
      <PageHead
        title="Scenarios"
        actions={
          <>
            <Button kind="ghost" href="/app/scenarios/pools">
              Recorded pools
            </Button>
            <Button kind="ghost" icon={Bot} href="/app/connect">
              Ask my agent
            </Button>
          </>
        }
      >
        Change the market and see what your strategy does.
      </PageHead>
      <Tabs<View> label="What to do" id="sc" value={view} items={VIEWS} change={setView} />
      <div id="sc-panel" role="tabpanel" aria-labelledby={`sc-${view}`}>
        {view === "play" ? <PlayOne choices={choicesOf(scenarios.data)} mine={mine} starters={starters} asked={asked} building={props.building} reload={scenarios.refresh} /> : <CompareMany choices={choicesOf(scenarios.data)} mine={mine} />}
      </div>
    </div>
  );
}

function PlayOne(props: { choices: readonly Choice[]; mine: readonly Subject[]; starters: readonly Subject[]; asked: string | null; building: boolean; reload: () => void }): ReactNode {
  const { choices, reload } = props;
  const all = [...props.mine, ...props.starters];
  const [who, setWho] = useState(all.find((s) => s.id === props.asked)?.id ?? all[0]?.id ?? "");
  const [what, setWhat] = useState("flash_crash");
  const [draft, setDraft] = useState<Draft | null>(props.building ? { name: "My scenario", events: [newEvent(0, "move")] } : null);
  const run = useRunScenario();
  const keep = useKeepScenario(
    useCallback(
      (ref: string) => {
        setDraft(null);
        setWhat(ref);
        reload();
      },
      [reload],
    ),
  );
  const subject = all.find((s) => s.id === who);
  const chosen = choices.find((c) => c.id === what);
  return (
    <div className="grid gap-10">
      <div className="scenario-pick">
        <label className="grid gap-2">
          <span className="text-text-2">Strategy</span>
          <select className="field" value={who} onChange={(e) => setWho(e.target.value)}>
            {props.mine.length === 0 ? null : (
              <optgroup label="Yours">
                {props.mine.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Example">
              {props.starters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <Button kind="primary" size="large" icon={Play} busy={run.busy} disabled={subject === undefined || (draft === null ? chosen === undefined : draft.events.length === 0)} onClick={() => (subject === undefined ? undefined : void run.run(subject.body, draft === null ? what : toWire(draft)))}>
          Play {draft === null ? (chosen?.name.toLowerCase() ?? "it") : "my scenario"}
        </Button>
      </div>
      {draft === null ? (
        <ul className="scenario-grid" aria-label="Scenarios">
          {choices.map((c) => (
            <li key={c.id}>
              <button type="button" className="scenario-card" aria-pressed={c.id === what} onClick={() => setWhat(c.id)}>
                <ScenarioSketch draft={c.draft} />
                <span className="mt-3 block text-lead font-semibold">{c.name}</span>
                <span className="block text-note text-text-2">{c.about}</span>
              </button>
              {c.id !== what || c.draft === null || c.draft.events.length === 0 ? null : (
                <button type="button" className="scenario-edit" onClick={() => setDraft(c.draft === null ? null : { ...c.draft, name: c.mine ? c.name : `My ${c.name.toLowerCase()}` })}>
                  <PenLine aria-hidden size={14} /> Change it
                </button>
              )}
            </li>
          ))}
          <li>
            <button type="button" className="scenario-card scenario-new" onClick={() => setDraft({ name: "My scenario", events: [newEvent(0, "move")] })}>
              <Plus aria-hidden size={26} strokeWidth={1.5} />
              <span className="mt-2 block text-lead font-semibold">Make your own</span>
              <span className="block text-note text-text-2">From a move, an order book or both.</span>
            </button>
          </li>
        </ul>
      ) : (
        <Builder draft={draft} change={setDraft} close={() => setDraft(null)} save={() => void keep.run(toWire(draft))} saving={keep.busy} />
      )}
      <Problem error={keep.error} />
      <Problem error={run.error} />
      {run.busy ? <Working title="Playing it twice" steps={[{ label: "Once as it happened, once with the scenario", state: "now" }]} /> : run.result === null ? null : <ScenarioResult r={run.result} />}
    </div>
  );
}

function Builder(props: { draft: Draft; change: (d: Draft) => void; close: () => void; save: () => void; saving: boolean }): ReactNode {
  const { draft, change } = props;
  const [picked, setPicked] = useState(draft.events[0]?.key ?? 0);
  const event = draft.events.find((e) => e.key === picked) ?? draft.events[0];
  const set = (e: DraftEvent): void => change({ ...draft, events: draft.events.map((x) => (x.key === e.key ? e : x)) });
  return (
    <section className="panel grid gap-6" aria-label="Your scenario">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input aria-label="Name" className="field !w-auto min-w-0 flex-1 sm:max-w-sm" maxLength={80} value={draft.name} onChange={(e) => change({ ...draft, name: e.target.value })} />
        <div className="flex gap-2">
          <Button kind="ghost" onClick={props.close}>
            Back
          </Button>
          <Button kind="secondary" icon={Save} busy={props.saving} disabled={draft.events.length === 0} onClick={props.save}>
            Save
          </Button>
        </div>
      </div>
      <ScenarioSketch draft={draft} />
      <div role="group" aria-label="Add an event" className="flex flex-wrap gap-2">
        {EVENT_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            className="chip"
            title={EVENTS[t].about}
            disabled={draft.events.length >= 12}
            onClick={() => {
              const key = Math.max(-1, ...draft.events.map((e) => e.key)) + 1;
              change({ ...draft, events: [...draft.events, newEvent(key, t)] });
              setPicked(key);
            }}
          >
            <Plus aria-hidden size={14} className="mr-1 inline" />
            {EVENTS[t].label}
          </button>
        ))}
      </div>
      {event === undefined ? (
        <p className="text-text-2">Add what should happen.</p>
      ) : (
        <div className="grid gap-6 border-t border-border pt-6 md:grid-cols-[200px_minmax(0,1fr)]">
          <ol className="grid content-start gap-1" aria-label="Events">
            {draft.events.map((e) => (
              <li key={e.key} className="flex items-center gap-1">
                <button type="button" aria-pressed={e.key === event.key} className="event-tab" onClick={() => setPicked(e.key)}>
                  {EVENTS[e.type].label}
                </button>
                <button type="button" aria-label={`Remove ${EVENTS[e.type].label.toLowerCase()}`} className="p-2 text-text-2 hover:text-loss" onClick={() => change({ ...draft, events: draft.events.filter((x) => x.key !== e.key) })}>
                  <Trash2 aria-hidden size={15} />
                </button>
              </li>
            ))}
          </ol>
          <div className="grid gap-4">
            <p className="text-text-2">{EVENTS[event.type].about}</p>
            {event.type === "thin_book" ? <Book event={event} change={set} /> : null}
            <EventFields event={event} change={set} />
          </div>
        </div>
      )}
    </section>
  );
}

/** The order book a scenario trades against: a simulated one, or a market's own right now. */
function Book(props: { event: DraftEvent; change: (e: DraftEvent) => void }): ReactNode {
  const { event, change } = props;
  const [symbol, setSymbol] = useState("SOL");
  const book = useOrderBook(symbol);
  const own = event.near !== PLAIN_BOOK && JSON.stringify(event.near) !== JSON.stringify(PLAIN_BOOK);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Market" value={symbol} options={["BTC", "ETH", "SOL"].map((s) => ({ value: s, label: s }))} change={setSymbol} />
        <Button kind="secondary" icon={BookOpen} disabled={book.state !== "ready"} onClick={() => (book.state === "ready" ? change({ ...event, near: book.data.near }) : undefined)}>
          Use {symbol}&apos;s order book now
        </Button>
        {own ? (
          <Button kind="ghost" onClick={() => change({ ...event, near: PLAIN_BOOK })}>
            Use the simulated one
          </Button>
        ) : null}
      </div>
      <p className="text-note text-text-2 num">{event.near.map((b) => `${shortUsd(b.bid_usd)} to sell into within ${String(b.within_pct)}%`).join(" · ")}</p>
      {book.state === "error" ? <Problem error={book.error} /> : null}
    </div>
  );
}

const MOST = 4;
const toggled = (list: readonly string[], id: string): string[] => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MOST ? [...list] : [...list, id]);

function CompareMany(props: { choices: readonly Choice[]; mine: readonly Subject[] }): ReactNode {
  const [who, setWho] = useState<readonly string[]>(props.mine.slice(0, 2).map((s) => s.id));
  const [what, setWhat] = useState<readonly string[]>(["calm", "flash_crash", "gap_down"]);
  const compare = useComparison();
  if (props.mine.length === 0)
    return (
      <p className="panel text-text-2">
        Save a strategy first, then put it beside others here.{" "}
        <Link to="/app/playbooks/new" className="text-accent-text hover:underline">
          New strategy
        </Link>
      </p>
    );
  const pick = (title: string, all: readonly { id: string; name: string }[], on: readonly string[], set: (v: readonly string[]) => void): ReactNode => (
    <div role="group" aria-label={title}>
      <p className="mb-2 text-text-2">
        {title} <span className="num">{on.length} of 4</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {all.map((x) => (
          <button key={x.id} type="button" className="chip" aria-pressed={on.includes(x.id)} disabled={!on.includes(x.id) && on.length >= MOST} onClick={() => set(toggled(on, x.id))}>
            {x.name}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="grid gap-8">
      {pick("Strategies", props.mine, who, setWho)}
      {pick("Scenarios", props.choices, what, setWhat)}
      <div>
        <Button kind="primary" size="large" icon={Play} busy={compare.busy} disabled={who.length === 0 || what.length === 0} onClick={() => void compare.run(who, what)}>
          Compare them
        </Button>
      </div>
      <Problem error={compare.error} />
      {compare.busy ? <Working title="Playing every pair" steps={[{ label: `${String(who.length)} strategies, ${String(what.length)} scenarios`, state: "now" }]} /> : compare.result === null ? null : <ComparisonGrid data={compare.result} />}
      <p className="text-note text-text-2">Same bars, same account rules for all. Simulated, and no replacement for validating.</p>
    </div>
  );
}
