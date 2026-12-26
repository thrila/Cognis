import { useMemo, type ReactNode } from "react";
import type { Backtest } from "../api/schemas.js";
import { BacktestView, marksOf, money, VERDICT } from "../components/backtest.js";
import { Problem } from "../components/controls.js";
import { Figure } from "../components/figure.js";
import { Fan, Landscape } from "../components/landscape.js";
import { Badge, Button, cx, Signed } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";
import { aroundOf, sameBars, saysAround } from "../domain/neighbours.js";
import type { Test } from "../domain/sweep.js";
import type { MapRun } from "../hooks/actions.js";
import { PricePanel } from "./PricePanel.js";

// One backtest and the 144 versions around it. Its result is on top of the landscape; the
// landscape fills in as the versions are tested.

export function TestResult(props: { backtest: Backtest; map: MapRun & { retry: () => void }; use: (t: Test) => void }): ReactNode {
  const { backtest, map } = props;
  const { result, program, symbol, timeframe } = backtest;
  const size = Number(program.account_size);
  const around = useMemo(() => aroundOf(map.parts, size), [map.parts, size]);
  const curves = useMemo(() => around.places.map((p) => p.test.curve), [around]);
  const own = around.places.find((p) => p.own)?.test.curve ?? null;
  const marks = useMemo(() => marksOf(result.recent_trades), [result]);
  const share = (Number(result.net_pnl) / size) * 100;
  const stopped = result.verdict === "not_yet" && Number(result.final_equity) <= Number(program.your_drawdown_floor) * 1.0005;
  const facts: [string, ReactNode][] = [
    ["Trades", String(result.trades)],
    ["Won", result.trades === 0 ? "None" : `${String(Math.round((result.wins / result.trades) * 100))}%`],
    ["Lowest point", `−${(result.worst_drawdown_bps / 100).toFixed(1)}%`],
    ["Account ends at", `−${(program.max_drawdown_bps / 100).toFixed(1)}%`],
  ];
  return (
    <div className="grid gap-10">
      <section aria-labelledby="res-h" className="stage-wide result-stage">
        <div className="stage-words">
          <div className="flex items-center gap-3">
            <TokenLogo symbol={symbol} size={36} />
            <div>
              <h2 id="res-h" className="text-large font-medium">
                {stopped ? "Stopped at your loss limit" : VERDICT[result.verdict].label}
              </h2>
              <p className="flex items-center gap-2 text-text-2">
                {symbol}, {timeframe} bars, {program.name} <Badge>Simulated</Badge>
              </p>
            </div>
          </div>
          <p className="mt-4">
            <Figure value={`${share > 0 ? "+" : share < 0 ? "−" : ""}${Math.abs(share).toFixed(Math.abs(share) < 0.1 ? 2 : 1)}`} unit="%" />
          </p>
          <p className="mt-2 text-lead">
            <Signed value={result.net_pnl} text={money(result.net_pnl.replace("-", ""))} /> <span className="text-text-2">after fees</span>
          </p>
        </div>
        <Landscape
          places={around.places}
          plan={around.plan}
          height={560}
          label={`Returns of ${String(around.places.length)} versions of this strategy, by stop and target`}
          use={(p) => {
            const t = around.places.find((x) => x.stop === p.stop && x.take === p.take)?.test;
            if (t !== undefined) props.use(t);
          }}
        />
        <p role="status" className="mx-auto mt-4 max-w-2xl text-center text-lead text-balance">
          {map.error !== null ? null : map.busy ? <span className="num text-text-2">Testing the versions around it: {around.places.length} of 144</span> : saysAround(around)}
        </p>
        {sameBars(map.parts, result.from, result.to) ? null : <p className="mt-1 text-center text-text-2">New prices arrived while these ran, so they can differ a little from your result.</p>}
        {map.error === null ? null : (
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-3">
            <Problem error={map.error} />
            <Button kind="secondary" onClick={map.retry}>
              Try again
            </Button>
          </div>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section aria-labelledby="fan-h" className="glass-card">
          <h3 id="fan-h" className="mb-3 text-lead font-medium">
            {map.busy || curves.length === 0 ? "Every version" : `All ${String(curves.length)} versions`} over the same months
          </h3>
          <Fan curves={curves} lit={own} height={190} label={`Equity of ${String(curves.length)} versions, with yours lit`} />
        </section>
        <dl className={cx("glass-card grid grid-cols-2 content-center gap-x-5 gap-y-7")}>
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-text-2">{k}</dt>
              <dd className="mt-1 text-giant font-light leading-9 tracking-tight num">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <BacktestView backtest={backtest} brief>
        <PricePanel title={`${symbol}, where it traded`} symbol={symbol} timeframe={timeframe} from={result.from} to={result.to} marks={marks} />
      </BacktestView>
    </div>
  );
}
