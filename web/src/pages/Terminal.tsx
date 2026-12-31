import type { ReactNode } from "react";
import { ArrowRight, BellPlus, Plus } from "lucide-react";
import type { Deployment, Hunt } from "../api/schemas.js";
import { money, PnlOf, STATUS } from "../components/deployment.js";
import { Sol } from "../components/hunt.js";
import { Link } from "../components/shell.js";
import { Button, Failure, Signed, Skeleton } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";
import { ago } from "../domain/format.js";
import { marketsOf, movers, totals } from "../domain/terminal.js";
import { leadsTo } from "../domain/toasts.js";
import { strategyPath } from "../domain/venue.js";
import { usePolling } from "../hooks/data.js";
import { useAssets, useInbox } from "../hooks/queries.js";
import { AgentPanel } from "./AgentPanel.js";

// Home at a glance: what is running, your agent, what happened and what is moving. Each line opens
// the thing itself; nothing is worked on here (owner, 2026-12-31: "home page is for summary").

function Part(props: { id: string; title: string; to?: string; more?: string; children: ReactNode }): ReactNode {
  return (
    <section aria-labelledby={`home-${props.id}`} className="home-part" data-part={props.id}>
      <header>
        <h2 id={`home-${props.id}`}>{props.title}</h2>
        {props.to === undefined ? null : (
          <Link to={props.to}>
            {props.more} <ArrowRight aria-hidden size={16} />
          </Link>
        )}
      </header>
      {props.children}
    </section>
  );
}

const MODE = { live: "Live", sandbox: "Sandbox", paper: "Paper" } as const;
const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The one number that matters, what it did today, and the one thing to start. */
function Lead(props: { runs: readonly Deployment[]; hunts: readonly Hunt[] }): ReactNode {
  const [first, ...rest] = totals(props.runs);
  const on = props.runs.length + props.hunts.length;
  const open = [first, ...rest].reduce((n, t) => n + (t?.open ?? 0), 0);
  return (
    <header className="home-lead">
      <h1 className="sr-only">Home</h1>
      <div className="home-worth">
        <p>{first === undefined ? "Right now" : MODE[first.mode]}</p>
        <strong className="display">{first === undefined ? (on === 0 ? "Nothing running" : `${String(on)} running`) : money(String(first.equity))}</strong>
        <p>
          {first === undefined ? null : (
            <span>
              <Signed value={String(first.today)} text={money(String(first.today))} /> today
            </span>
          )}
          {first === undefined ? null : <span>{on} running</span>}
          {open === 0 ? null : <span>{count(open, "trade", "trades")} open</span>}
          {rest.map((t) => (
            <span key={t.mode}>
              {MODE[t.mode]} {money(String(t.equity))}
            </span>
          ))}
        </p>
      </div>
      <nav aria-label="Start something" className="home-acts">
        <Button kind="primary" icon={Plus} href="/app/playbooks/new">
          New strategy
        </Button>
        <Button icon={BellPlus} href="/app/alerts?view=watching">
          New alert
        </Button>
      </nav>
    </header>
  );
}

function RunList(props: { runs: readonly Deployment[]; hunts: readonly Hunt[]; over: readonly Deployment[] }): ReactNode {
  const row = (id: string, to: string, symbol: string, name: string, about: string, value: ReactNode): ReactNode => (
    <li key={id}>
      <Link to={to} className="run-line">
        <TokenLogo symbol={symbol} size={36} />
        <span className="min-w-0">
          <b>{name}</b>
          <small>{about}</small>
        </span>
        {value}
      </Link>
    </li>
  );
  const line = (d: Deployment): ReactNode => row(d.id, `/app/desk/${d.id}`, d.position?.symbol ?? d.symbol, d.name, `${marketsOf(d)} ${d.timeframe ?? ""} · ${d.mode}${d.ended_at === null ? "" : `, ${STATUS[d.status].label.toLowerCase()}`}`, <PnlOf d={d} />);
  return (
    <ul className="run-lines">
      {props.runs.map(line)}
      {props.hunts.map((h) => row(h.id, strategyPath(h.id), "SOL", h.name, `Pump.fun · ${h.mode}`, <Sol value={h.pnl_sol} />))}
      {props.over.map(line)}
    </ul>
  );
}

function Movers(): ReactNode {
  const res = useAssets("perp ");
  usePolling(res, true, 60_000);
  if (res.state === "loading") return <div><Skeleton className="h-40 w-full" /></div>;
  if (res.state === "error") return <div><Failure what="Today's movers" error={res.error} retry={res.retry} /></div>;
  const top = movers(res.data.assets, 6);
  if (top.length === 0) return <p className="text-text-2">No daily changes to show right now.</p>;
  return (
    <ul className="movers">
      {top.map((m) => (
        <li key={m.symbol}>
          <Link to={`/app/markets/${encodeURIComponent(m.symbol)}`}>
            <b>{m.symbol}</b>
            <span aria-hidden className="mover-bar" data-down={m.change < 0 ? "" : undefined}>
              <i style={{ width: `${String(m.share * 50)}%` }} />
            </span>
            <Signed value={String(m.change)} text={`${Math.abs(m.change).toFixed(2)}%`} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Inbox(): ReactNode {
  const res = useInbox();
  if (res.state === "error") return <div><Failure what="The inbox" error={res.error} retry={res.retry} /></div>;
  if (res.state === "loading") return <div><Skeleton className="h-24 w-full" /></div>;
  if (res.data.length === 0) return <p className="text-text-2">Nothing yet. Trades, stops and alerts land here.</p>;
  return (
    <ol className="feed">
      {res.data.slice(0, 4).map((n) => (
        <li key={n.id} data-severity={n.severity}>
          <Link to={leadsTo(n) ?? "/app/alerts"}>
            <b>{n.title}</b>
            <time dateTime={new Date(n.created_at).toISOString()}>{ago(n.created_at, Date.now())}</time>
            <small>{n.body}</small>
          </Link>
        </li>
      ))}
    </ol>
  );
}

const SHOWN = 5;
export function Terminal(props: { runs: readonly Deployment[]; hunts: readonly Hunt[]; over: readonly Deployment[]; needs: ReactNode }): ReactNode {
  const { runs, hunts } = props;
  const over = runs.length + hunts.length > 0 ? [] : [...props.over].sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0)).slice(0, SHOWN);
  return (
    <div className="home">
      <Lead runs={runs} hunts={hunts} />
      {props.needs}
      <div className="home-pair">
        <Part id="runs" title={over.length > 0 ? "Last runs" : "Running"}>
          <RunList runs={runs} hunts={hunts} over={over} />
        </Part>
        <Part id="agent" title="Your agent">
          <AgentPanel />
        </Part>
      </div>
      <div className="home-pair">
        <Part id="feed" title="What happened" to="/app/alerts" more="All alerts">
          <Inbox />
        </Part>
        <Part id="movers" title="Moving today" to="/app/markets" more="Markets">
          <Movers />
        </Part>
      </div>
    </div>
  );
}
