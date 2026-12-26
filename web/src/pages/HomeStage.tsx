import { useEffect, useMemo, type ReactNode } from "react";
import type { Deployment, Hunt } from "../api/schemas.js";
import { ModeBadge, money, PnlOf } from "../components/deployment.js";
import { Figure } from "../components/figure.js";
import { HuntBadges, Sol } from "../components/hunt.js";
import { Link } from "../components/shell.js";
import { StageChart, StageLine } from "../components/stage-chart.js";
import { Button } from "../components/ui.js";
import { barMs, barsFor } from "../domain/prices.js";
import { dealsOf, roomLeft } from "../domain/stage.js";
import { strategyPath } from "../domain/venue.js";
import { usePolling } from "../hooks/data.js";
import { useChart, useDeployment, useHunt } from "../hooks/queries.js";

// The top of Home: the user's main run across the whole width, with what it is worth over it and
// how far it is from being stopped under it. `side` is what needs the user.

const HEIGHT = 560;
const WEIGHT = { live: 2, sandbox: 1, paper: 0 } as const;
/** The run to open on: live before paper, then one with a trade open, then the newest. */
export const mainRun = (on: readonly Deployment[]): Deployment | null =>
  [...on].sort((a, b) => WEIGHT[b.mode] - WEIGHT[a.mode] || Number(b.position !== null) - Number(a.position !== null) || b.created_at - a.created_at)[0] ?? null;

function Stage(props: { to: string; name: string; badges: ReactNode; about: string; figure: ReactNode; change: ReactNode; why: string; chart: ReactNode; foot: ReactNode; side: ReactNode }): ReactNode {
  return (
    <section aria-label={props.name} className="stage-wide home-stage">
      <div className="stage-words home-words">
        <div>
          <h1 className="text-large font-medium">
            <Link to={props.to} className="hover:underline">
              {props.name}
            </Link>
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-text-2">
            {props.badges}
            {props.about}
          </p>
          <p className="mt-3">{props.figure}</p>
          <p className="mt-2 flex flex-wrap items-baseline gap-x-3 text-lead">
            {props.change}
            <span className="text-text-2">{props.why}</span>
          </p>
        </div>
        {props.side}
      </div>
      <div className="home-chart">{props.chart}</div>
      {props.foot}
    </section>
  );
}

export function RunStage(props: { d: Deployment; side: ReactNode }): ReactNode {
  const { d } = props;
  const timeframe = d.timeframe ?? "1h";
  const need = Math.min(1_000, Math.ceil(barsFor(d.created_at - 96 * barMs(timeframe), Date.now(), timeframe) / 50) * 50);
  const chart = useChart(`${d.symbol} ${timeframe} ${String(need)}`);
  const detail = useDeployment(d.id);
  usePolling(chart, true, 20_000);
  // Home stays open for hours: prices that failed once are asked for again without a reload.
  const again = chart.state === "error" ? chart.retry : null;
  useEffect(() => {
    if (again === null) return;
    const id = window.setTimeout(again, 20_000);
    return () => window.clearTimeout(id);
  }, [again]);
  usePolling(detail, true, 10_000);
  const orders = detail.state === "ready" ? detail.data.orders : null;
  const deals = useMemo(() => dealsOf(orders ?? []), [orders]);
  const p = d.position;
  const open = p === null ? null : { side: p.side, entry: Number(p.entry), stop: Number(p.stop), take: p.take === null ? null : Number(p.take) };
  const room = roomLeft({ equity: Number(d.equity), daily: Number(d.floors.daily), dayStart: Number(d.start_of_day), whole: Number(d.floors.drawdown), start: Number(d.starting) });
  return (
    <Stage
      to={`/app/desk/${d.id}`}
      name={d.name}
      badges={<ModeBadge mode={d.mode} />}
      about={`${d.symbol}, ${d.program}`}
      figure={<Figure value={money(d.equity)} />}
      change={<PnlOf d={d} />}
      why={d.last?.why ?? "Waiting for the first price."}
      side={props.side}
      chart={
        chart.state === "ready" ? (
          <StageChart bars={chart.data.candles} deals={deals} open={open} height={HEIGHT} label={`${d.symbol} price${open === null ? ", no trade open" : `, ${open.side} from ${String(open.entry)}`}`} />
        ) : (
          <div role="status" className="stage-chart grid content-end justify-center pb-16 text-text-2" style={{ height: HEIGHT }}>
            {chart.state === "error" ? (
              <span className="grid justify-items-center gap-3">
                Prices are not loading right now.
                <Button kind="secondary" onClick={chart.retry}>
                  Try again
                </Button>
              </span>
            ) : (
              "Loading prices"
            )}
          </div>
        )
      }
      foot={
        <div className="home-room">
          <span>
            <b className="num">{money(String(room.left))}</b> left before we stop it{room.line === "day" ? " for today" : ""}
          </span>
          <div role="progressbar" aria-label="Room left" aria-valuenow={Math.round(room.percent)} aria-valuemin={0} aria-valuemax={100} data-low={room.percent < 25 ? "" : undefined}>
            <i style={{ width: `${String(room.percent)}%` }} />
          </div>
        </div>
      }
    />
  );
}

export function HuntStage(props: { h: Hunt; side: ReactNode; trial: ReactNode }): ReactNode {
  const { h } = props;
  const detail = useHunt(h.id);
  usePolling(detail, true, 10_000);
  const saved = detail.state === "ready" ? detail.data.points.map((p) => ({ at: p.at, value: Number(p.equity_sol) })) : [];
  const points = [{ at: h.created_at, value: Number(h.start_sol) }, ...saved.filter((p) => p.at > h.created_at), ...(h.last_at !== null && h.last_at > (saved.at(-1)?.at ?? h.created_at) ? [{ at: h.last_at, value: Number(h.equity_sol) }] : [])];
  return (
    <Stage
      to={strategyPath(h.id)}
      name={h.name}
      badges={<HuntBadges h={h} />}
      about="Pump.fun"
      figure={<Figure value={h.equity_sol} unit="SOL" />}
      change={<Sol value={h.pnl_sol} />}
      why={h.why ?? "Starting."}
      side={props.side}
      chart={<StageLine points={points} floor={Number(h.loss_line_sol)} height={HEIGHT} label={`Worth ${h.equity_sol} SOL, started at ${h.start_sol}`} />}
      foot={props.trial}
    />
  );
}
