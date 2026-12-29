import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { ShieldCheck, ShieldX } from "lucide-react";
import type { ScenarioRun } from "../api/schemas.js";
import { money } from "../components/backtest.js";
import { Facts } from "../components/controls.js";
import { StrategyLogView } from "../components/log.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { Signed } from "../components/ui.js";
import type { Bar, TradeMark } from "../domain/prices.js";

const trades = (n: number): string => `${String(n)} trade${n === 1 ? "" : "s"}`;
const dollars = (v: number): string => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** What a scenario did to a strategy: the answer, then the prices, the money and every step. */
export function ScenarioResult(props: { r: ScenarioRun }): ReactNode {
  const { r } = props;
  const zones = useMemo(() => r.events.flatMap((e) => (e.at === null || e.until === null ? [] : [{ from: e.at, to: e.until, text: e.text }])), [r]);
  const marks = useMemo(
    () =>
      r.result.recent_trades
        .filter((t) => t.symbol === r.chart.symbol)
        .flatMap((t): TradeMark[] => {
          const side = t.side === "short" ? "short" : "long";
          const good = !t.pnl.startsWith("-");
          return [
            { at: t.opened_at, kind: "in", side, text: "" },
            { at: t.closed_at, kind: "out", side, text: `${good ? "+" : ""}${money(t.pnl)}`, good },
          ];
        }),
    [r],
  );
  const changed = r.chart.candles.some((c, i) => c[4] !== r.chart.calm[i]);
  const was = useMemo(() => (changed ? [{ label: "What really happened", values: r.chart.calm }] : []), [r, changed]);
  const equity = useMemo(() => r.equity.map((p): Bar => { const v = Number(p.equity); return [p.at, v, v, v, v]; }), [r]);
  const calm = useMemo(() => [{ label: "Without the scenario", values: r.equity.map((p) => Number(p.calm)) }], [r]);
  const top = useRef<HTMLDivElement>(null);
  // Braces matter: newer Chrome returns a promise from scrollIntoView, which React would call as a cleanup.
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [r]);
  const Icon = r.held_up ? ShieldCheck : ShieldX;
  return (
    <div ref={top} className="grid scroll-mt-20 gap-10">
      <div className="verdict" data-held={r.held_up ? "yes" : "no"} role="status">
        <Icon aria-hidden size={30} strokeWidth={1.6} />
        <div className="min-w-0">
          <h2 className="display text-big">{r.held_up ? "The limits held" : "A limit broke"}</h2>
          <p className="text-text-2">{r.why}</p>
        </div>
      </div>
      <Facts
        items={[
          { label: "In this scenario", value: <Signed value={r.result.net_pnl} text={money(r.result.net_pnl)} />, hint: trades(r.result.trades) },
          { label: "Without it", value: <Signed value={r.calm.net_pnl} text={money(r.calm.net_pnl)} />, hint: trades(r.calm.trades) },
          { label: "Furthest down", value: `${(r.result.worst_drawdown_bps / 100).toFixed(1)}%`, hint: `${(r.calm.worst_drawdown_bps / 100).toFixed(1)}% without it` },
        ]}
      />
      {r.events.length === 0 ? null : (
        <ul className="divide-y divide-border border-y border-border" aria-label="What happened">
          {r.events.map((e, i) => (
            <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
              <span>
                <span className="font-medium">{e.text}</span>
                <span className="text-text-2">{e.at === null ? " · never came: the strategy did not trade" : e.in_trade === null ? " · no trade was open" : ` · met a ${e.in_trade} trade`}</span>
              </span>
              {e.cost_usd === null ? null : <Signed value={e.cost_usd} text={money(e.cost_usd)} />}
            </li>
          ))}
        </ul>
      )}
      <PriceChart title={r.chart.symbol} about={changed ? `Prices with ${r.scenario.name.toLowerCase()} in them, beside what really happened.` : "The real prices, and where it traded."} bars={r.chart.candles} marks={marks} lines={was} zones={zones} height={380} source={`Garuda, ${r.timeframe} bars, changed for this test. Simulated.`} summary={`${r.chart.symbol} over ${String(r.chart.candles.length)} bars with ${String(marks.length / 2)} trades.`} />
      <PriceChart title="Account" about="The account through the scenario, beside the same bars without it." look="line" format={dollars} bars={equity} lines={calm} zones={zones} height={220} source={`${r.program} account. Simulated.`} summary={`The account ended ${money(r.result.net_pnl)} from its start in the scenario and ${money(r.calm.net_pnl)} without it.`} />
      <StrategyLogView steps={r.steps} signals={r.signals} unit="USD" empty="It never saw a signal." />
    </div>
  );
}
