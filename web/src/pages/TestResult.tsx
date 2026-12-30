import { hasTarget } from "../domain/runway.js";
import { useMemo, useState, type ReactNode } from "react";
import type { Backtest } from "../api/schemas.js";
import { BacktestView, marksOf, money, VERDICT } from "../components/backtest.js";
import { RecordPanel } from "./Record.js";
import { Problem } from "../components/controls.js";
import { Figure } from "../components/figure.js";
import { Fan, Landscape } from "../components/landscape.js";
import { Badge, Button, cx, Signed } from "../components/ui.js";
import { LogoStack, TokenLogo } from "../components/ui/TokenLogo.js";
import { shown, type Axis } from "../domain/strategy-file.js";
import { aroundOf, sameBars, saysAround } from "../domain/neighbours.js";
import type { Test } from "../domain/sweep.js";
import type { MapRun } from "../hooks/actions.js";
import { PricePanel } from "./PricePanel.js";

// One backtest and the versions around it. Its result is on top of the landscape; the
// landscape fills in as the versions are tested.

const FROM = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function TestResult(props: { backtest: Backtest; map: MapRun & { retry: () => void }; numbers: readonly Axis[]; setOver: (names: readonly string[]) => void; use: (t: Test) => void }): ReactNode {
  const { backtest, map } = props;
  const { result, program, universe, timeframe, markets } = backtest;
  const [market, setMarket] = useState<string | null>(null);
  // The market that traded most, until another is picked.
  const symbol = markets.find((m) => m.symbol === market)?.symbol ?? markets.reduce((a, b) => (b.trades > a.trades ? b : a), markets[0] ?? { symbol: universe[0] ?? "", trades: 0 }).symbol;
  // Older prices are fetched a little at a time, and some markets are new: one may start well after the rest.
  const late = markets.filter((m) => m.from - Math.min(...markets.map((x) => x.from)) > 7 * 86_400_000);
  const axes = map.parts[0]?.axes ?? [];
  const size = Number(program.account_size);
  const aims = hasTarget(size, Number(program.target));
  const around = useMemo(() => aroundOf(map.parts, size), [map.parts, size]);
  const curves = useMemo(() => around.places.map((p) => p.test.curve), [around]);
  const own = around.places.find((p) => p.own)?.test.curve ?? null;
  const marks = useMemo(() => marksOf(result.recent_trades.filter((t) => t.symbol === symbol)), [result, symbol]);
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
            <LogoStack symbols={universe} size={36} />
            <div>
              <h2 id="res-h" className="text-large font-medium">
                {stopped ? "Stopped at your loss limit" : aims || result.trades === 0 ? VERDICT[result.verdict].label : result.net_pnl.startsWith("-") ? "Lost money" : "Made money"}
              </h2>
              <p className="flex items-center gap-2 text-text-2">
                {universe.length > 3 ? `${String(universe.length)} markets` : universe.join(", ")}, {timeframe} bars, {program.name} <Badge>Simulated</Badge>
              </p>
            </div>
          </div>
          <p className="mt-4">
            <Figure value={`${share > 0 ? "+" : share < 0 ? "−" : ""}${Math.abs(share).toFixed(Math.abs(share) < 0.1 ? 2 : 1)}`} unit="%" />
          </p>
          <p className="mt-2 text-lead">
            <Signed value={result.net_pnl} text={money(result.net_pnl.replace("-", ""))} /> <span className="text-text-2">after fees</span>
          </p>
          {backtest.not_tested === undefined ? null : <p className="mt-2 text-small text-text-2">{backtest.not_tested}</p>}
        </div>
        <Landscape
          places={around.places}
          plan={around.plan}
          height={560}
          axes={{ along: axes.at(-1)?.label ?? "", down: axes.length > 1 ? (axes[0]?.label ?? null) : null }}
          name={(p) => (axes.length > 1 ? [p.down, p.along] : [p.along]).map((v, i) => `${axes[i]?.label ?? ""}: ${shown(v)}`).join(" · ")}
          label={`Returns of ${String(around.places.length)} versions of this strategy, by ${axes.map((a) => a.label).join(" and ")}`}
          use={(p) => {
            const t = around.places.find((x) => x.down === p.down && x.along === p.along)?.test;
            if (t !== undefined) props.use(t);
          }}
        />
        <p role="status" className="mx-auto mt-4 max-w-2xl text-center text-lead text-balance">
          {map.error !== null ? null : map.busy ? <span className="num text-text-2">Testing the versions around it: {around.places.length}{around.total > 0 ? ` of ${String(around.total)}` : ""}</span> : saysAround(around)}
        </p>
        {props.numbers.length < 3 || axes.length < 2 ? null : <AxisPicker axes={axes} numbers={props.numbers} change={props.setOver} />}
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
      {markets.length < 2 ? null : (
        <section aria-labelledby="by-h">
          <h3 id="by-h" className="section-h">
            Market by market
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {markets.map((m) => (
              <li key={m.symbol}>
                <button type="button" className="by-market" aria-pressed={m.symbol === symbol} onClick={() => setMarket(m.symbol)}>
                  <TokenLogo symbol={m.symbol} size={32} />
                  <span className="mr-auto min-w-0">
                    <span className="block font-medium">{m.symbol}</span>
                    <span className="block text-note text-text-2 num">{m.trades === 0 ? "No trades" : `${String(m.trades)} trades, ${String(m.wins)} won`}</span>
                    {late.includes(m) ? <span className="block text-note text-warn">Prices from {FROM.format(m.from)}</span> : null}
                  </span>
                  <Signed value={m.pnl} text={money(m.pnl.replace("-", ""))} />
                </button>
              </li>
            ))}
          </ul>
          {late.length === 0 ? null : <p className="mt-3 text-note text-text-2">Some markets have shorter price histories. Older prices are still being collected, so a later test may give another result.</p>}
        </section>
      )}
      <BacktestView backtest={backtest} brief>
        <PricePanel title={`${symbol}, where it traded`} symbol={symbol} timeframe={timeframe} from={result.from} to={result.to} marks={marks} />
      </BacktestView>
      <RecordPanel key={backtest.fingerprint} backtest={backtest} />
    </div>
  );
}

/** Which two variables the map is over. Picking the one on the other side swaps them. */
function AxisPicker(props: { axes: readonly Axis[]; numbers: readonly Axis[]; change: (names: readonly string[]) => void }): ReactNode {
  const [x = "", y = ""] = props.axes.map((a) => a.name);
  const pick = (label: string, value: string, set: (v: string) => void): ReactNode => (
    <select aria-label={label} className="field !w-auto" value={value} onChange={(e) => set(e.target.value)}>
      {props.numbers.map((n) => (
        <option key={n.name} value={n.name}>
          {n.label}
        </option>
      ))}
    </select>
  );
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-text-2">
      Compare {pick("First variable", x, (v) => props.change([v, v === y ? x : y]))} with {pick("Second variable", y, (v) => props.change([v === x ? y : x, v]))}
    </div>
  );
}
