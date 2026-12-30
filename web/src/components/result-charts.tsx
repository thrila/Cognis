import { useMemo, type ReactNode } from "react";
import type { Backtest } from "../api/schemas.js";
import { byDay, spread, underwater } from "../domain/results.js";
import { BarPlot } from "./bar-plot-lazy.js";

// How a backtest got its result: how far under its best, what each day made, what each trade made.

export const dollars = (v: number): string => `${v < 0 ? "−" : "+"}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 10 ? 2 : 0 })}`;
const below = (v: number): string => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%`;
/** Whole dollars, for a scale. */
export const round = (v: number): string => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
export const dayOf = (at: number): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function ResultCharts(props: { result: Backtest["result"] }): ReactNode {
  const { result } = props;
  const drawn = useMemo(() => {
    const points = result.curve.map((c) => ({ at: c.at, equity: Number(c.equity) }));
    const trades = [...result.recent_trades].sort((a, b) => a.closed_at - b.closed_at);
    return { points, under: underwater(points), days: byDay(points), trades, each: trades.map((t) => ({ at: t.closed_at, value: Number(t.pnl) })) };
  }, [result]);
  const { points, under, days, trades, each } = drawn;
  if (points.length < 2 || result.trades === 0) return null;
  const [d, t] = [spread(days), spread(each)];
  const part = trades.length < result.trades ? `the last ${String(trades.length)} of ${String(result.trades)}, ` : "";
  return (
    <div className="result-charts">
      <BarPlot area title="Below its best" columns={under} value={below} mark={(v) => `${String(v).replace("-", "−")}%`} name={(i) => dayOf(under[i]?.at ?? 0)} rest={`${below(spread(under).worst)} at the lowest`} />
      <BarPlot title="Each day" columns={days} value={dollars} mark={round} name={(i) => dayOf(days[i]?.at ?? 0)} rest={`${String(d.up)} up, ${String(d.down)} down`} />
      <BarPlot title="Each trade" columns={each} value={dollars} mark={round} tick={(i) => dayOf(each[i]?.at ?? 0)} name={(i) => `${trades[i]?.symbol ?? ""} ${trades[i]?.side ?? ""}, ${dayOf(each[i]?.at ?? 0)}`} rest={`${part}best ${dollars(t.best)}, worst ${dollars(t.worst)}`} />
    </div>
  );
}
