import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, OctagonX, Plus, ShieldCheck } from "lucide-react";
import type { Deployment, DeploymentDetail, Guardrails, Hunt, Playbook } from "../api/schemas.js";
import { Facts, Meter, PageHead, Problem } from "../components/controls.js";
import { DeploymentFacts, deskMarks, levelsOf, ModeBadge, money, PnlOf, running, STATUS } from "../components/deployment.js";
import { GuardrailSliders } from "../components/guardrails.js";
import { HuntBadges, hunting, Sol } from "../components/hunt.js";
import { PumpTrack, StepTrack } from "../components/path.js";
import { Runway } from "../components/runway.js";
import { Link } from "../components/shell.js";
import { Badge, Button, cx, Failure, Loading, Signed, Skeleton, Stale } from "../components/ui.js";
import { ago } from "../domain/format.js";
import { controlsFor, same } from "../domain/guardrails.js";
import { trialWords } from "../domain/hunt.js";
import { nextStep, nextWords, share, timeLeft, type Standing } from "../domain/steps.js";
import { newStrategy, pumpStanding, pumpWords, strategyPath } from "../domain/venue.js";
import { useStopDeployment, useTighten } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { barMs } from "../domain/prices.js";
import { HuntStage, mainRun, RunStage } from "./HomeStage.js";
import { PricePanel } from "./PricePanel.js";
import { useDeployment, useDeployments, useHunts, usePlaybooks, usePrograms, useReadiness } from "../hooks/queries.js";

// Home: what needs you, what is running, and where each strategy stands. Then one run up close,
// with its guardrails and its stop button.

export function DeskPage(): ReactNode {
  const list = useDeployments("all");
  const hunts = useHunts("all");
  const books = usePlaybooks("all");
  usePolling(list, list.state === "ready" && list.data.some(running), 5000);
  usePolling(hunts, hunts.state === "ready" && hunts.data.some(hunting), 5000);
  if (list.state === "loading" || hunts.state === "loading" || books.state === "loading") return <HomeLoading />;
  if (list.state === "error") return <Failure what="Your runs" error={list.error} retry={list.retry} />;
  if (hunts.state === "error") return <Failure what="Your Pump.fun strategies" error={hunts.error} retry={hunts.retry} />;
  if (books.state === "error") return <Failure what="Your strategies" error={books.error} retry={books.retry} />;
  if (list.data.length === 0 && hunts.data.length === 0 && books.data.length === 0) return <FirstRun />;
  const on = list.data.filter(running);
  const huntsOn = hunts.data.filter(hunting);
  const over = [...list.data.filter((d) => !running(d)).map((d) => ({ at: d.ended_at ?? d.created_at, id: d.id, node: <OverRun d={d} /> })), ...hunts.data.filter((h) => !hunting(h)).map((h) => ({ at: h.ended_at ?? h.created_at, id: h.id, node: <OverHunt h={h} /> }))].sort((a, b) => b.at - a.at);
  const main = mainRun(on);
  const mainHunt = main === null ? (huntsOn[0] ?? null) : null;
  const rest = on.filter((d) => d !== main);
  const restHunts = huntsOn.filter((h) => h !== mainHunt);
  const needs = <NeedsYou hunts={hunts.data} />;
  return (
    <>
    {main === null ? null : <RunStage key={main.id} d={main} side={needs} />}
    {mainHunt === null ? null : <HuntStage key={mainHunt.id} h={mainHunt} side={needs} trial={<div className="home-room"><TrialMeter h={mainHunt} /></div>} />}
    <div className={cx("screen", (main !== null || mainHunt !== null) && "home-below")}>
      {main === null && mainHunt === null ? (
        <>
          <PageHead
            title="Nothing is running"
            actions={
              <Button kind="primary" icon={Plus} href="/app/playbooks/new">
                New strategy
              </Button>
            }
          >
            Take a strategy to its next step.
          </PageHead>
          {needs}
        </>
      ) : null}
      <Stale error={list.stale ?? hunts.stale} />
      {rest.length + restHunts.length === 0 ? null : <section aria-labelledby="run-h">
        <h2 id="run-h" className="section-h">
          Also running
        </h2>
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rest.map((d) => (
            <li key={d.id}>
              <RunCard d={d} />
            </li>
          ))}
          {restHunts.map((h) => (
            <li key={h.id}>
              <HuntCard h={h} />
            </li>
          ))}
        </ul>
      </section>}
      {books.data.length + hunts.data.length === 0 ? null : <Strategies books={books.data} hunts={hunts.data} runs={list.data} />}
      {over.length === 0 ? null : (
        <details className="group">
          <summary className="section-h cursor-pointer">Finished ({over.length})</summary>
          <ul className="divide-y divide-border border-y border-border">
            {over.map((o) => (
              <li key={o.id}>{o.node}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
    </>
  );
}

function HomeLoading(): ReactNode {
  return (
    <div className="screen" role="status">
      <span className="sr-only">Loading your home</span>
      <Skeleton className="mt-6 h-24 w-96 max-w-full" />
      <Skeleton className="h-96 w-full" />
      <div className="grid gap-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </div>
  );
}

const ROADS = [
  { to: newStrategy("garuda"), title: "Trade on Garuda", text: "Crypto, stocks and FX, on a prop firm's account.", steps: ["Build rules", "Backtest", "Validate", "12 h on paper", "Go live"], action: "Build a strategy" },
  { to: newStrategy("pumpfun"), title: "Trade on Pump.fun", text: "New Solana tokens, from your own wallet.", steps: ["Set filters", "Set limits", "12 h on paper", "Sign each trade"], action: "Build a strategy" },
] as const;

/** Nothing here yet: the two things to do, and what each takes. */
function FirstRun(): ReactNode {
  return (
    <div className="screen">
      <PageHead title="What do you want to trade?">Everything starts on paper. No money moves until you say so.</PageHead>
      <ul className="grid gap-4 md:grid-cols-2">
        {ROADS.map((r) => (
          <li key={r.to} className="panel grid content-start gap-5">
            <div>
              <h2 className="display text-big leading-7">{r.title}</h2>
              <p className="mt-1 text-text-2">{r.text}</p>
            </div>
            <ol className="road">
              {r.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <div>
              <Button kind="primary" size="large" href={r.to}>
                {r.action}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-text-2">
        Use Claude or another agent?{" "}
        <Link to="/app/connect" className="text-accent-text underline underline-offset-2">
          Connect it
        </Link>{" "}
        and ask it to do this.
      </p>
    </div>
  );
}

function NeedsYou(props: { hunts: readonly Hunt[] }): ReactNode {
  const asks = props.hunts.flatMap((h) => h.asks.map((a) => ({ h, a })));
  const ready = props.hunts.filter((h) => h.trial?.passed === true && h.live_open && h.status === "active");
  if (asks.length + ready.length === 0) return null;
  return (
    <section aria-labelledby="need-h" className="glass-card home-need">
      <h2 id="need-h" className="section-h">
        Needs you
      </h2>
      <ul className="grid gap-2">
        {asks.map(({ h, a }) => (
          <li key={a.id} className="need-row">
            <span>
              <b>
                Sign to {a.kind} {a.symbol}
              </b>{" "}
              {h.name}
            </span>
            <Button kind="primary" href={strategyPath(h.id)}>
              Open
            </Button>
          </li>
        ))}
        {ready.map((h) => (
          <li key={h.id} className="need-row">
            <span>
              <b>{h.name}</b> passed its trial
            </span>
            <Button kind="primary" href={strategyPath(h.id)}>
              Take it live
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RunCard(props: { d: Deployment }): ReactNode {
  const { d } = props;
  return (
    <Link to={`/app/desk/${d.id}`} className="glass-card run-glass">
      <span className="block min-w-0">
        <span className="block truncate text-large font-semibold">{d.name}</span>
        <span className="mt-1.5 flex flex-wrap items-center gap-2 text-text-2">
          <ModeBadge mode={d.mode} />
          {d.symbol} · {d.program}
        </span>
        <span className="mt-3 flex items-baseline gap-3">
          <span className="display text-figure leading-none">{money(d.equity)}</span>
          <PnlOf d={d} />
        </span>
      </span>
      <span className="block min-w-0">
        <Runway end={Number(d.floors.program_drawdown)} stop={Number(d.floors.drawdown)} start={Number(d.starting)} target={Number(d.floors.target)} equity={Number(d.equity)} />
        <span className="mt-2 block text-note text-text-2">{d.last?.why ?? "Waiting for the first price."}</span>
      </span>
    </Link>
  );
}

const TrialMeter = ({ h }: { h: Hunt }): ReactNode => (h.trial === null ? null : <Meter label="Trial time" live value={share(h.trial.ran_ms, h.trial.needs_ms)} done={h.trial.passed} left={trialWords(h.trial)} right={timeLeft(h.trial.ran_ms, h.trial.needs_ms)} />);

function HuntCard(props: { h: Hunt }): ReactNode {
  const { h } = props;
  return (
    <Link to={strategyPath(h.id)} className="glass-card run-glass">
      <span className="block min-w-0">
        <span className="block truncate text-large font-semibold">{h.name}</span>
        <span className="mt-1.5 flex flex-wrap items-center gap-2 text-text-2">
          <HuntBadges h={h} />
          Pump.fun
        </span>
        <span className="mt-3 flex items-baseline gap-3">
          <span className="display text-figure leading-none">{h.equity_sol} SOL</span>
          <Sol value={h.pnl_sol} />
        </span>
      </span>
      <span className="block min-w-0">
        <TrialMeter h={h} />
        <span className="mt-2 block text-note text-text-2">{h.why ?? "Starting."}</span>
      </span>
    </Link>
  );
}

const SHOWN = 5;
function Strategies(props: { books: readonly Playbook[]; hunts: readonly Hunt[]; runs: readonly Deployment[] }): ReactNode {
  const all = [...props.books.map((p) => ({ id: p.id, at: p.created_at, node: <StrategyRow p={p} runs={props.runs} /> })), ...props.hunts.map((h) => ({ id: h.id, at: h.created_at, node: <PumpRow h={h} /> }))].sort((a, b) => b.at - a.at);
  return (
    <section aria-labelledby="str-h">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="str-h" className="section-h">
          Your strategies
        </h2>
        {all.length > SHOWN ? (
          <Link to="/app/playbooks" className="text-text-2 hover:text-text">
            See all {all.length}
          </Link>
        ) : null}
      </div>
      <ul className="divide-y divide-border border-y border-border">
        {all.slice(0, SHOWN).map((r) => (
          <li key={r.id}>{r.node}</li>
        ))}
      </ul>
    </section>
  );
}

/** One strategy, where it stands and the one thing to do next. */
export function StrategyRow(props: { p: Playbook; runs: readonly Deployment[] }): ReactNode {
  const { p } = props;
  const ref = `${p.id}@${String(p.version)}`;
  const res = useReadiness(p.validated_on === null ? null : `${ref} ${p.validated_on}`);
  const mine = props.runs.filter((r) => r.playbook === ref && running(r));
  const known = res.state === "ready" ? res.data : null;
  const at: Standing = {
    validated: known?.validation?.result.passed === true,
    tradable: known?.tradable === true,
    onPaper: mine.some((r) => r.mode === "paper"),
    live: mine.some((r) => r.mode === "live"),
  };
  const loading = p.validated_on !== null && res.state === "loading";
  return (
    <Link to={`/app/playbooks/${p.id}?step=${nextStep(at)}`} className="strategy-row">
      <span className="min-w-0">
        <span className="block truncate text-lead font-medium">{p.name}</span>
        <span className="block text-text-2">
          Garuda · {p.spec.side === "long" ? "Buys" : "Shorts"} {p.symbol}, {p.spec.timeframe} bars
        </span>
      </span>
      {loading ? <Skeleton className="h-8 w-[310px] max-w-full" /> : <StepTrack standing={at} />}
      <span className="flex items-center justify-end gap-1.5 font-medium">
        {loading ? "" : nextWords(at)}
        <ArrowRight aria-hidden size={16} strokeWidth={1.75} />
      </span>
    </Link>
  );
}

/** The same row for a strategy on Pump.fun. */
export function PumpRow(props: { h: Hunt }): ReactNode {
  const { h } = props;
  const at = pumpStanding(h);
  return (
    <Link to={strategyPath(h.id)} className="strategy-row">
      <span className="min-w-0">
        <span className="block truncate text-lead font-medium">{h.name}</span>
        <span className="block text-text-2">Pump.fun · {pumpWords(h.hunt)}</span>
      </span>
      <PumpTrack done={at.done} next={at.next} />
      <span className="flex items-center justify-end gap-1.5 font-medium">
        {at.words}
        <ArrowRight aria-hidden size={16} strokeWidth={1.75} />
      </span>
    </Link>
  );
}

function OverRow(props: { to: string; name: string; badge: ReactNode; at: number; result: ReactNode }): ReactNode {
  return (
    <Link to={props.to} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 px-1 py-3 hover:bg-text/4 sm:grid-cols-[1.4fr_1fr_auto]">
      <span className="truncate font-medium">{props.name}</span>
      <span className="flex items-center gap-2 text-text-2">
        {props.badge}
        <span className="hidden sm:inline">{ago(props.at, Date.now())}</span>
      </span>
      {props.result}
    </Link>
  );
}
const OverRun = ({ d }: { d: Deployment }): ReactNode => <OverRow to={`/app/desk/${d.id}`} name={d.name} badge={<Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>} at={d.ended_at ?? d.created_at} result={<PnlOf d={d} />} />;
const OverHunt = ({ h }: { h: Hunt }): ReactNode => <OverRow to={strategyPath(h.id)} name={h.name} badge={<HuntBadges h={h} />} at={h.ended_at ?? h.created_at} result={<Sol value={h.pnl_sol} />} />;

/** Bars of price before the start, for context. */
const LEAD = 60;

function Prices(props: { d: DeploymentDetail; timeframe: string; live: boolean }): ReactNode {
  const { d, timeframe } = props;
  // The page reloads every few seconds; keep the same objects until a trade changes.
  const orders = JSON.stringify(d.orders);
  const position = JSON.stringify(d.position);
  const marks = useMemo(() => deskMarks(d.orders), [orders]);
  const levels = useMemo(() => levelsOf(d.position), [position]);
  return <PricePanel title={`${d.symbol} price`} symbol={d.symbol} timeframe={timeframe} from={d.created_at - LEAD * barMs(timeframe)} to={d.ended_at} marks={marks} levels={levels} live={props.live} />;
}

const when = (at: number): string => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The limits in force, and the way to tighten them while it runs. */
function Limits(props: { d: DeploymentDetail; live: boolean; refresh: () => void }): ReactNode {
  const { d } = props;
  const programs = usePrograms("all");
  const program = programs.state === "ready" ? programs.data.programs.find((p) => p.name === d.program) : undefined;
  const [draft, setDraft] = useState<Guardrails | null>(null);
  const tighten = useTighten(() => {
    setDraft(null);
    props.refresh();
  });
  if (program === undefined) return null;
  const changed = draft !== null && !same(draft, d.policy);
  return (
    <section aria-labelledby="lim-h" className="panel">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="lim-h" className="section-h !mb-0">
          Guardrails
        </h2>
        {props.live && draft === null ? (
          <Button kind="secondary" icon={ShieldCheck} onClick={() => setDraft(d.policy)}>
            Tighten
          </Button>
        ) : null}
      </div>
      {draft === null ? (
        <Facts items={controlsFor(program).map((c) => ({ label: c.label, value: c.show(d.policy[c.key]) }))} />
      ) : (
        <>
          <GuardrailSliders program={program} value={draft} atMost={d.policy} change={setDraft} />
          <p className={d.mode === "paper" ? "mt-5 text-warn" : "mt-5 text-text-2"}>{d.mode === "paper" ? "Changing these ends this run's trial: it is no longer the setup you validated." : "These can only get tighter while it runs."}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button kind="primary" busy={tighten.busy} disabled={!changed} onClick={() => void tighten.run(d.id, draft)}>
              Tighten now
            </Button>
            <Button kind="ghost" onClick={() => setDraft(null)}>
              Keep as is
            </Button>
          </div>
          <Problem error={tighten.error} />
        </>
      )}
    </section>
  );
}

export function DeploymentPage(props: { id: string }): ReactNode {
  const res = useDeployment(props.id);
  const live = res.state === "ready" && running(res.data);
  usePolling(res, live, 4000);
  const refresh = res.state === "ready" ? res.refresh : () => undefined;
  const stop = useStopDeployment(refresh);
  if (res.state === "loading") return <Loading label="Loading the run" />;
  if (res.state === "error") return <Failure what="This run" error={res.error} retry={res.retry} />;
  const d = res.data;
  return (
    <div className="screen">
      <Stale error={res.stale} />
      <PageHead
        title={d.name}
        actions={
          live ? (
            <button type="button" disabled={stop.busy || d.status === "stopping"} onClick={() => void stop.run(d.id)} className="inline-flex h-10 items-center gap-2 rounded-full border border-loss px-5 font-medium text-loss hover:bg-loss/10 disabled:opacity-50">
              <OctagonX aria-hidden size={18} strokeWidth={1.75} />
              {d.status === "stopping" ? "Stopping" : "Stop and close"}
            </button>
          ) : undefined
        }
      >
        <span className="flex flex-wrap items-center gap-2">
          <ModeBadge mode={d.mode} />
          <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
          {d.symbol} · {d.program}
          {d.own ? null : " · from the leaderboard"}
        </span>
        <span role="status" className="mt-3 block text-lead text-text">
          {d.status_reason ?? d.last?.why ?? "Started. First check on the way."}
        </span>
        <Problem error={stop.error} />
      </PageHead>

      <DeploymentFacts d={d} height={320} />

      {d.position === null ? null : (
        <section aria-labelledby="pos-h">
          <h2 id="pos-h" className="section-h">
            Open trade
          </h2>
          <Facts
            items={[
              { label: d.position.side === "short" ? "Short" : "Long", value: `${d.position.size} ${d.symbol}` },
              { label: "In at", value: `$${d.position.entry}` },
              { label: "Stop", value: `$${d.position.stop}` },
              ...(d.position.take === null ? [] : [{ label: "Target", value: `$${d.position.take}` }]),
              ...(d.last === null ? [] : [{ label: "Price now", value: `$${d.last.price}` }]),
            ]}
          />
          {d.mode === "paper" ? null : <p className="mt-2 text-note text-text-2">Cognis sends the closing order. If Cognis is unreachable, close it at the venue.</p>}
        </section>
      )}

      {d.timeframe === null ? null : <Prices d={d} timeframe={d.timeframe} live={live} />}
      <Limits d={d} live={d.status === "active"} refresh={refresh} />

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="ord-h" className="min-w-0">
          <h2 id="ord-h" className="section-h">
            Orders
          </h2>
          {d.orders.length === 0 ? (
            <p className="text-text-2">None yet. Rules are checked at each bar close.</p>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {d.orders.map((o) => (
                <li key={o.id} className="grid grid-cols-[1fr_auto] gap-x-4 py-2.5">
                  <span>
                    <span className="font-medium">
                      {o.kind === "open" ? "Open" : "Close"} {o.side}
                    </span>{" "}
                    <span className="num">{o.size}</span>
                    {o.price === null ? null : <span className="text-text-2 num"> at ${o.price}</span>}
                  </span>
                  {o.pnl === null ? <span className="text-text-2">{o.status}</span> : <Signed value={o.pnl} text={money(o.pnl)} />}
                  <span className="col-span-2 text-note text-text-2">
                    {o.note ?? o.reason} · {when(o.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="ev-h" className="min-w-0">
          <h2 id="ev-h" className="section-h">
            Log
          </h2>
          <ol className="divide-y divide-border border-y border-border">
            {d.events.map((e, i) => (
              <li key={`${String(e.at)}-${String(i)}`} className="flex items-baseline justify-between gap-4 py-2.5">
                {e.text}
                <time dateTime={new Date(e.at).toISOString()} className="shrink-0 text-note text-text-2 num">
                  {when(e.at)}
                </time>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
