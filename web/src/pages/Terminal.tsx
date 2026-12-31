import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, BellPlus, CandlestickChart, Plus, Zap } from "lucide-react";
import type { Deployment, Hunt } from "../api/schemas.js";
import { money, PnlOf, STATUS } from "../components/deployment.js";
import { Sol } from "../components/hunt.js";
import { Link } from "../components/shell.js";
import { Button, cx, Failure, Signed, Skeleton } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";
import { ago } from "../domain/format.js";
import { priceText } from "../domain/prices.js";
import { marketsOf, movers, totals } from "../domain/terminal.js";
import { leadsTo } from "../domain/toasts.js";
import { strategyPath } from "../domain/venue.js";
import { usePolling } from "../hooks/data.js";
import { useAssets, useInbox } from "../hooks/queries.js";
import { AgentPanel } from "./AgentPanel.js";

// Home at a glance: what is running, your agent, what happened and what is moving. Each line opens
// the thing itself; nothing is worked on here (owner, 2026-12-31: "home page is for summary").

export function Tile(props: { area: string; title: string; aside?: ReactNode; children: ReactNode; flush?: boolean }): ReactNode {
  return (
    <section aria-labelledby={`tile-${props.area}`} className="tile" style={{ gridArea: props.area }}>
      <header className="tile-head">
        <h2 id={`tile-${props.area}`}>{props.title}</h2>
        {props.aside}
      </header>
      <div className={cx("tile-body", props.flush === true && "is-flush")}>{props.children}</div>
    </section>
  );
}

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
function Clock(): ReactNode {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);
  return <time dateTime={new Date(now).toISOString()}>{CLOCK.format(now)}</time>;
}

const MODE = { live: "Live", sandbox: "Sandbox", paper: "Paper" } as const;
function Status(props: { runs: readonly Deployment[]; hunts: readonly Hunt[] }): ReactNode {
  const all = totals(props.runs);
  return (
    <dl className="term-status">
      <div>
        <dt>Running</dt>
        <dd>{props.runs.length + props.hunts.length}</dd>
      </div>
      {all.map((t) => (
        <div key={t.mode}>
          <dt>{MODE[t.mode]}</dt>
          <dd>{money(String(t.equity))}</dd>
          <dd>
            <Signed value={String(t.today)} text={money(String(t.today))} /> today
          </dd>
        </div>
      ))}
      {all.length === 0 ? null : (
        <div>
          <dt>Trades open</dt>
          <dd>{all.reduce((n, t) => n + t.open, 0)}</dd>
        </div>
      )}
      <div className="term-clock">
        <dt>UTC</dt>
        <dd>
          <Clock />
        </dd>
      </div>
    </dl>
  );
}

function RunList(props: { runs: readonly Deployment[]; hunts: readonly Hunt[]; over: readonly Deployment[] }): ReactNode {
  const row = (id: string, to: string, symbol: string, name: string, about: string, value: ReactNode): ReactNode => (
    <li key={id}>
      <Link to={to} className="run-line">
        <TokenLogo symbol={symbol} size={22} />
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
  if (res.state === "loading") return <div className="tile-wait"><Skeleton className="h-40 w-full" /></div>;
  if (res.state === "error") return <div className="tile-wait"><Failure what="Today's movers" error={res.error} retry={res.retry} /></div>;
  const top = movers(res.data.assets, 8);
  if (top.length === 0) return <p className="text-text-2">No daily changes to show right now.</p>;
  return (
    <ul className="movers">
      {top.map((m) => (
        <li key={m.symbol}>
          <Link to={`/app/markets/${encodeURIComponent(m.symbol)}`}>
            <b>{m.symbol}</b>
            <span className="num text-text-2">{m.price === null ? "" : priceText(m.price)}</span>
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
  if (res.state === "error") return <div className="tile-wait"><Failure what="The inbox" error={res.error} retry={res.retry} /></div>;
  if (res.state === "loading") return <div className="tile-wait"><Skeleton className="h-24 w-full" /></div>;
  if (res.data.length === 0) return <p className="text-text-2">Nothing yet. Trades, stops and alerts land here.</p>;
  return (
    <ol className="feed">
      {res.data.slice(0, 5).map((n) => (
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

/** The four things people come to do, one press each. */
function Actions(): ReactNode {
  return (
    <nav aria-label="Start something" className="home-acts">
      <Button kind="primary" icon={Plus} href="/app/playbooks/new">
        New strategy
      </Button>
      <Button icon={BellPlus} href="/app/alerts?view=watching">
        New alert
      </Button>
      <Button icon={CandlestickChart} href="/app/markets">
        Markets
      </Button>
      <Button icon={Zap} href="/app/scenarios">
        Replay a crash
      </Button>
    </nav>
  );
}

const SHOWN = 6;
export function Terminal(props: { runs: readonly Deployment[]; hunts: readonly Hunt[]; over: readonly Deployment[]; needs: ReactNode }): ReactNode {
  const { runs, hunts } = props;
  const over = [...props.over].sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0)).slice(0, Math.max(0, SHOWN - runs.length - hunts.length));
  return (
    <div className="term">
      <Status runs={runs} hunts={hunts} />
      {props.needs}
      <Actions />
      <div className="term-grid">
        <Tile area="runs" title={runs.length + hunts.length === 0 ? "Last runs" : "Runs"} flush>
          {runs.length + hunts.length + over.length === 0 ? <p className="text-text-2">Nothing has run yet.</p> : <RunList runs={runs} hunts={hunts} over={over} />}
        </Tile>
        <Tile area="agent" title="Your agent">
          <AgentPanel />
        </Tile>
        <Tile
          area="feed"
          title="What happened"
          flush
          aside={
            <Link to="/app/alerts" className="tile-link">
              Alerts <ArrowRight aria-hidden size={14} />
            </Link>
          }
        >
          <Inbox />
        </Tile>
        <Tile area="movers" title="Moving most today" flush>
          <Movers />
        </Tile>
      </div>
    </div>
  );
}
