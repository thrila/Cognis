import { useMemo, type ReactNode } from "react";
import { OctagonX, Plus } from "lucide-react";
import type { DeploymentDetail } from "../api/schemas.js";
import { DeploymentFacts, deskMarks, levelsOf, ModeBadge, money, PnlOf, roomToday, running, STATUS } from "../components/deployment.js";
import { Runway } from "../components/runway.js";
import { Link } from "../components/shell.js";
import { Figures, Stage } from "../components/stage.js";
import { Badge, Button, Failure, Loading, Signed, Stale } from "../components/ui.js";
import { ago } from "../domain/format.js";
import { useStopDeployment } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { barMs } from "../domain/prices.js";
import { PricePanel } from "./PricePanel.js";
import { useDeployment, useDeployments } from "../hooks/queries.js";

// The desk: every playbook at work, and one of them up close with its stop button.

export function DeskPage(): ReactNode {
  const list = useDeployments("all");
  usePolling(list, list.state === "ready" && list.data.some(running), 5000);
  if (list.state === "loading") return <Loading label="Loading your desk" />;
  if (list.state === "error") return <Failure what="Your desk" error={list.error} retry={list.retry} />;
  const now = Date.now();
  const on = list.data.filter(running);
  const off = list.data.filter((d) => !running(d));
  if (list.data.length === 0)
    return (
      <div className="screen">
        <Stage
          seed={21}
          title="Nothing is trading yet."
          actions={
            <>
              <Button kind="primary" size="large" icon={Plus} href="/app/playbooks">
                Choose a playbook
              </Button>
              <Button kind="ghost" size="large" href="/app/connect">
                Let my agent do it
              </Button>
            </>
          }
        >
          Pick a playbook, test it against a challenge&rsquo;s limits, and run it here on paper with live prices. When one holds up, point it at a venue account.
        </Stage>
      </div>
    );
  const open = on.reduce((sum, d) => sum + Number(d.equity) - Number(d.starting), 0).toFixed(2);
  const tightest = on.length === 0 ? null : Math.min(...on.map(roomToday));
  return (
    <div className="screen">
      <Stage
        seed={21}
        title={on.length === 0 ? "Nothing is running right now." : on.length === 1 ? "One playbook at work." : `${String(on.length)} playbooks at work.`}
        actions={
          <Button kind="primary" size="large" icon={Plus} href="/app/playbooks">
            Start another
          </Button>
        }
        {...(on.length === 0
          ? {}
          : {
              aside: (
                <Figures
                  items={[
                    { label: "Profit so far", value: <Signed value={open} text={money(open)} /> },
                    { label: "Trades today", value: String(on.reduce((sum, d) => sum + d.trades_today, 0)) },
                    { label: on.length === 1 ? "Day's room left" : "Least room left today", value: `${String(tightest)}%` },
                  ]}
                />
              ),
            })}
      />
      <Stale error={list.stale} />
      {on.length === 0 ? null : (
        <ul className="grid gap-4">
          {on.map((d) => (
            <li key={d.id}>
              <Link to={`/app/desk/${d.id}`} className="panel grid gap-x-12 gap-y-6 transition-colors duration-150 hover:border-accent-line lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-center">
                <span className="block">
                  <span className="block text-[19px] font-semibold leading-6">{d.name}</span>
                  <span className="mt-2 flex flex-wrap items-center gap-2 text-text-2">
                    <ModeBadge mode={d.mode} />
                    <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                    {d.symbol} · {d.program}
                  </span>
                  <span className="mt-5 flex items-baseline gap-3">
                    <span className="display text-[34px] leading-none">{money(d.equity)}</span>
                    <PnlOf d={d} />
                  </span>
                </span>
                <span className="block">
                  <Runway end={Number(d.floors.program_drawdown)} stop={Number(d.floors.drawdown)} start={Number(d.starting)} target={Number(d.floors.target)} equity={Number(d.equity)} />
                  <span className="mt-3 block text-text-2">{d.last === null ? "Waiting for the first price." : d.last.why}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {off.length === 0 ? null : (
        <section aria-labelledby="done-h">
          <h2 id="done-h" className="display mb-4 text-[22px]">
            Finished
          </h2>
          <ul className="divide-y divide-border border-y border-border">
            {off.map((d) => (
              <li key={d.id}>
                <Link to={`/app/desk/${d.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 px-1 py-4 hover:bg-text/4 sm:grid-cols-[1.4fr_1fr_auto]">
                  <span className="text-[15px] font-medium">
                    {d.name} <span className="font-normal text-text-2">{d.symbol}</span>
                  </span>
                  <span className="flex items-center gap-2 text-text-2">
                    <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                    <span className="hidden sm:inline">{ago(d.ended_at ?? d.created_at, now)}</span>
                  </span>
                  <PnlOf d={d} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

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

const when = (at: number): string => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function DeploymentPage(props: { id: string }): ReactNode {
  const res = useDeployment(props.id);
  const live = res.state === "ready" && running(res.data);
  usePolling(res, live, 4000);
  const stop = useStopDeployment(res.state === "ready" ? res.refresh : () => undefined);
  if (res.state === "loading") return <Loading label="Loading the deployment" />;
  if (res.state === "error") return <Failure what="This deployment" error={res.error} retry={res.retry} />;
  const d = res.data;
  return (
    <div className="mx-auto max-w-6xl space-y-8 p-4 pb-16 lg:p-8">
      <Stale error={res.stale} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold leading-8 tracking-tight">{d.name}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-text-2">
            <ModeBadge mode={d.mode} />
            <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
            {d.symbol} · {d.program} limits
          </p>
          {d.own ? null : <p className="mt-2 text-[13px] text-text-2">From the leaderboard, on paper. Its rules stay with its author.</p>}
        </div>
        {live ? (
          <div className="text-right">
            <button type="button" disabled={stop.busy || d.status === "stopping"} onClick={() => void stop.run(d.id)} className="inline-flex h-10 items-center gap-2 rounded-full border border-loss px-5 font-medium text-loss hover:bg-loss/10 disabled:opacity-50">
              <OctagonX aria-hidden size={18} strokeWidth={1.75} />
              {d.status === "stopping" ? "Stopping" : "Stop and close"}
            </button>
            {stop.error === null ? null : (
              <p role="alert" className="mt-2 text-loss">
                {stop.error.message}
              </p>
            )}
          </div>
        ) : null}
      </header>

      <p role="status" className="text-[15px] leading-6">
        {d.status_reason ?? d.last?.why ?? "Started. Its first check is on the way."}
      </p>

      <DeploymentFacts d={d} height={340} />

      {d.timeframe === null ? null : <Prices d={d} timeframe={d.timeframe} live={live} />}

      {d.position === null ? null : (
        <section aria-labelledby="pos-h" className="card p-4">
          <h2 id="pos-h" className="font-semibold">
            Open trade: {d.position.side} <span className="num">{d.position.size}</span> {d.symbol}
          </h2>
          <p className="mt-1 text-text-2">
            In at <b className="font-medium text-text num">${d.position.entry}</b>, out at <b className="font-medium text-text num">${d.position.stop}</b>
            {d.position.take === null ? null : (
              <>
                {" "}
                or <b className="font-medium text-text num">${d.position.take}</b>
              </>
            )}
            {d.last === null ? null : (
              <>
                . Price now <b className="font-medium text-text num">${d.last.price}</b>
              </>
            )}
            .
          </p>
          {d.mode === "paper" ? null : <p className="mt-1 text-[13px] text-text-2">Cognis watches the stop and sends the closing order. Check the venue directly if Cognis is ever unreachable.</p>}
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="ord-h" className="min-w-0">
          <h2 id="ord-h" className="mb-3 text-[15px] font-semibold">
            Orders
          </h2>
          {d.orders.length === 0 ? (
            <p className="text-text-2">None yet. It checks its rules at each bar close.</p>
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
                  <span className="col-span-2 text-[13px] text-text-2">
                    {o.note ?? o.reason} · {when(o.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="ev-h" className="min-w-0">
          <h2 id="ev-h" className="mb-3 text-[15px] font-semibold">
            What happened
          </h2>
          <ol className="divide-y divide-border border-y border-border">
            {d.events.map((e, i) => (
              <li key={`${String(e.at)}-${String(i)}`} className="py-2.5">
                {e.text}
                <time dateTime={new Date(e.at).toISOString()} className="block text-[13px] text-text-2">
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
