import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Plus } from "lucide-react";
import type { Deployment, DeploymentDetail, Hunt } from "../api/schemas.js";
import { Facts, Meter } from "../components/controls.js";
import { BarPlot } from "../components/bar-plot-lazy.js";
import { deskMarks, levelsOf, ModeBadge, money, PnlOf, STATUS } from "../components/deployment.js";
import { HuntBadges, Sol } from "../components/hunt.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { dayOf, dollars, round } from "../components/result-charts.js";
import { Runway } from "../components/runway.js";
import { Link } from "../components/shell.js";
import { Badge, Button, cx, Failure, Signed, Skeleton } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";
import { ago } from "../domain/format.js";
import { barMs, priceText, type Bar } from "../domain/prices.js";
import { roomLeft } from "../domain/stage.js";
import { movers, totals, tradeResults } from "../domain/terminal.js";
import { strategyPath } from "../domain/venue.js";
import { usePolling } from "../hooks/data.js";
import { useAssets, useDeployment, useHunt, useInbox } from "../hooks/queries.js";
import { PricePanel } from "./PricePanel.js";

// Home as a trading terminal: tiles edge to edge, one run up close in the middle, and everything
// about it around it. Picking another run in the list changes every tile at once.

export type Pick = { readonly kind: "run"; readonly d: Deployment } | { readonly kind: "hunt"; readonly h: Hunt } | null;
const WEIGHT = { live: 2, sandbox: 1, paper: 0 } as const;
/** The run to open on: live before paper, then one with a trade open, then the newest. */
const first = (on: readonly Deployment[]): Deployment | undefined => [...on].sort((a, b) => WEIGHT[b.mode] - WEIGHT[a.mode] || Number(b.position !== null) - Number(a.position !== null) || b.created_at - a.created_at)[0];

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

function RunList(props: { runs: readonly Deployment[]; hunts: readonly Hunt[]; over: readonly Deployment[]; picked: string | null; pick: (id: string) => void }): ReactNode {
  const row = (id: string, symbol: string, name: string, about: string, value: ReactNode): ReactNode => (
    <li key={id}>
      <button type="button" className="run-line" aria-pressed={id === props.picked} onClick={() => props.pick(id)}>
        <TokenLogo symbol={symbol} size={22} />
        <span className="min-w-0">
          <b>{name}</b>
          <small>{about}</small>
        </span>
        {value}
      </button>
    </li>
  );
  const line = (d: Deployment): ReactNode => row(d.id, d.symbol, d.name, `${d.symbol} ${d.timeframe ?? ""} · ${d.mode}${d.ended_at === null ? "" : `, ${STATUS[d.status].label.toLowerCase()}`}`, <PnlOf d={d} />);
  return (
    <ul className="run-lines">
      {props.runs.map(line)}
      {props.hunts.map((h) => row(h.id, "SOL", h.name, `Pump.fun · ${h.mode}`, <Sol value={h.pnl_sol} />))}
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
      {res.data.slice(0, 7).map((n) => (
        <li key={n.id} data-severity={n.severity}>
          <time dateTime={new Date(n.created_at).toISOString()}>{ago(n.created_at, Date.now())}</time>
          <span>
            <b>{n.title}</b> {n.body}
          </span>
        </li>
      ))}
    </ol>
  );
}

function RunTiles(props: { d: Deployment }): ReactNode {
  const { d } = props;
  const res = useDeployment(d.id);
  const live = d.ended_at === null;
  usePolling(res, live, 10_000);
  const detail: DeploymentDetail | null = res.state === "ready" ? res.data : null;
  // Read again every few seconds: the same objects are kept until a trade changes.
  const orders = JSON.stringify(detail?.orders ?? []);
  const position = JSON.stringify(d.position);
  const marks = useMemo(() => deskMarks(detail?.orders ?? []), [orders]);
  const levels = useMemo(() => levelsOf(d.position), [position]);
  const trades = useMemo(() => tradeResults(detail?.orders ?? []), [orders]);
  const timeframe = d.timeframe ?? "1h";
  const [equity, starting] = [Number(d.equity), Number(d.starting)];
  const room = roomLeft({ equity, daily: Number(d.floors.daily), dayStart: Number(d.start_of_day), whole: Number(d.floors.drawdown), start: starting });
  const won = trades.filter((t) => t.value > 0).length;
  return (
    <>
      <section aria-label={d.name} className="tile" style={{ gridArea: "chart" }}>
        <header className="term-lead">
          <div className="min-w-0">
            <h1>
              <Link to={`/app/desk/${d.id}`}>{d.name}</Link>
            </h1>
            <p>
              <ModeBadge mode={d.mode} />
              {live ? null : <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>}
              <span>{(live ? d.last?.why : d.status_reason) ?? (live ? "Waiting for the first price." : "Over.")}</span>
            </p>
          </div>
          <div className="term-worth">
            <b>{money(d.equity)}</b>
            <PnlOf d={d} />
          </div>
        </header>
        <div className="tile-body">
          <PricePanel key={d.id} title={`${d.symbol}, ${timeframe}`} symbol={d.symbol} timeframe={timeframe} from={d.created_at - 60 * barMs(timeframe)} to={d.ended_at} marks={marks} levels={levels} live={live} height={440} />
        </div>
      </section>
      <Tile
        area="risk"
        title={live ? "Room left" : "Room it had left"}
        aside={
          <Link to={`/app/desk/${d.id}`} className="tile-link">
            Open run <ArrowRight aria-hidden size={14} />
          </Link>
        }
      >
        <p className="gauge" data-low={room.percent < 25 ? "" : undefined}>
          <b>{Math.round(room.percent)}%</b>
          <span>
            {money(String(room.left))} {live ? `before we stop it${room.line === "day" ? " for today" : ""}` : "from the line that stops it"}
          </span>
        </p>
        <Meter label="Room left" value={room.percent} left="Stop" right="Full" />
        <div className="mt-6">
          <Runway end={Number(d.floors.program_drawdown)} stop={Number(d.floors.drawdown)} start={starting} target={Number(d.floors.target)} equity={equity} />
        </div>
        <Facts
          className="tile-facts"
          items={
            d.position === null
              ? [
                  { label: "Open trade", value: "None" },
                  { label: "Trades today", value: `${String(d.trades_today)} of ${String(d.policy.max_trades_per_day)}` },
                ]
              : [
                  { label: d.position.side === "short" ? "Short" : "Long", value: d.position.size },
                  { label: "In at", value: priceText(Number(d.position.entry)) },
                  { label: "Stop", value: priceText(Number(d.position.stop)) },
                  { label: "Now", value: d.last === null ? "None" : priceText(Number(d.last.price)) },
                ]
          }
        />
      </Tile>
      <Tile area="trades" title="Trades" aside={trades.length === 0 ? null : <span className="num text-text-2">{`${String(won)} of ${String(trades.length)} won`}</span>}>
        {res.state === "error" ? (
          <Failure what="The trades" error={res.error} retry={res.retry} />
        ) : detail === null ? (
          <Skeleton className="h-40 w-full" />
        ) : trades.length === 0 ? (
          <p className="text-text-2">No trade has closed yet. Each one becomes a bar here.</p>
        ) : (
          <BarPlot title="What each made" columns={trades} value={dollars} mark={round} name={(i) => dayOf(trades[i]?.at ?? 0)} rest={`${String(won)} up, ${String(trades.length - won)} down`} height={170} />
        )}
      </Tile>
    </>
  );
}

const sol = (v: number): string => `${v.toFixed(3)} SOL`;
function HuntTiles(props: { h: Hunt; trial: ReactNode }): ReactNode {
  const { h } = props;
  const res = useHunt(h.id);
  usePolling(res, h.ended_at === null, 10_000);
  const saved = JSON.stringify(res.state === "ready" ? res.data.points : []);
  const bars = useMemo((): Bar[] => {
    const points = res.state === "ready" ? res.data.points.map((p) => [p.at, Number(p.equity_sol)] as const) : [];
    const whole = [[h.created_at, Number(h.start_sol)] as const, ...points.filter(([at]) => at >= h.created_at + 1_000)];
    // One value a second at most, which is as fine as the chart's own clock.
    return [...new Map(whole.map(([at, v]) => [Math.floor(at / 1_000) * 1_000, v]))].sort((a, b) => a[0] - b[0]).map(([at, v]): Bar => [at, v, v, v, v]);
  }, [saved, h.created_at, h.start_sol]);
  const levels = useMemo(() => [{ name: "We stop", value: Number(h.loss_line_sol), tone: "loss" as const }], [h.loss_line_sol]);
  return (
    <>
      <section aria-label={h.name} className="tile" style={{ gridArea: "chart" }}>
        <header className="term-lead">
          <div className="min-w-0">
            <h1>
              <Link to={strategyPath(h.id)}>{h.name}</Link>
            </h1>
            <p>
              <HuntBadges h={h} />
              <span>{h.why ?? "Starting."}</span>
            </p>
          </div>
          <div className="term-worth">
            <b>{h.equity_sol} SOL</b>
            <Sol value={h.pnl_sol} />
          </div>
        </header>
        <div className="tile-body">
          <PriceChart title="What it is worth" source="Pump.fun, at live quotes." summary={`Worth ${h.equity_sol} SOL, started at ${h.start_sol}.`} bars={bars} levels={levels} look="line" format={sol} height={440} />
        </div>
      </section>
      <Tile area="risk" title="Trial">
        {props.trial}
        <Facts className="tile-facts" items={[{ label: "Started with", value: `${h.start_sol} SOL` }, { label: "We stop at", value: `${h.loss_line_sol} SOL` }]} />
      </Tile>
      <Tile area="trades" title="Trades">
        <p className="text-text-2">
          <Link to={strategyPath(h.id)} className="text-accent-text hover:underline">
            See what it bought and sold
          </Link>
        </p>
      </Tile>
    </>
  );
}

export function Terminal(props: { runs: readonly Deployment[]; hunts: readonly Hunt[]; over: readonly Deployment[]; needs: ReactNode; trial: (h: Hunt) => ReactNode }): ReactNode {
  const { runs, hunts } = props;
  const over = [...props.over].sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0)).slice(0, Math.max(0, 6 - runs.length - hunts.length));
  const [picked, pick] = useState<string | null>(null);
  const everyRun = [...runs, ...over];
  const d = everyRun.find((r) => r.id === picked) ?? (hunts.some((h) => h.id === picked) ? undefined : (first(runs) ?? (hunts.length === 0 ? over[0] : undefined)));
  const h = d === undefined ? (hunts.find((x) => x.id === picked) ?? hunts[0]) : undefined;
  return (
    <div className="term">
      <Status runs={runs} hunts={hunts} />
      {props.needs}
      <div className="term-grid">
        <Tile
          area="runs"
          title="Runs"
          flush
          aside={
            <Link to="/app/playbooks/new" className="tile-link" label="New strategy">
              <Plus aria-hidden size={14} /> New
            </Link>
          }
        >
          <RunList runs={runs} hunts={hunts} over={over} picked={d?.id ?? h?.id ?? null} pick={pick} />
        </Tile>
        {d === undefined ? h === undefined ? null : <HuntTiles key={h.id} h={h} trial={props.trial(h)} /> : <RunTiles key={d.id} d={d} />}
        <Tile area="movers" title="Moving most today" flush>
          <Movers />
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
      </div>
      {runs.length + hunts.length === 0 ? (
        <p className="term-idle">
          Nothing is running right now.
          <Button kind="primary" icon={Plus} href="/app/playbooks/new">
            New strategy
          </Button>
        </p>
      ) : null}
    </div>
  );
}
