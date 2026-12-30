import { useMemo, type ReactNode } from "react";
import type { Backtest } from "../api/schemas.js";
import { byDay, saysTrades, spread, underwater } from "../domain/results.js";
import { BarPlot } from "./bar-plot-lazy.js";
import { DayGrid } from "./day-grid.js";

// How a backtest got its result, told in order: each trade standing on the last, then the days, then how deep it went.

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
  const [d, low] = [spread(days), under.reduce((a, b) => (b.value < a.value ? b : a), under[0] ?? { at: 0, value: 0 })];
  const part = trades.length < result.trades ? `The last ${String(trades.length)} of ${String(result.trades)}` : `${String(trades.length)} in order`;
  const bestDay = days.find((x) => x.value === d.best);
  return (
    <div className="result-charts">
      <BarPlot stacked title={saysTrades(each, (v) => dollars(v).slice(1))} columns={each} value={dollars} mark={round} height={270} tick={(i) => dayOf(each[i]?.at ?? 0)} name={(i) => `${trades[i]?.symbol ?? ""} ${trades[i]?.side ?? ""}, ${dayOf(each[i]?.at ?? 0)}`} rest={part} />
      {days.length > MOST_DAYS ? (
        <BarPlot title={dayWords(d.best, bestDay)} columns={days} value={dollars} mark={round} name={(i) => dayOf(days[i]?.at ?? 0)} rest={`${String(d.up)} up, ${String(d.down)} down`} />
      ) : (
        <DayGrid title={dayWords(d.best, bestDay)} days={days} value={dollars} name={dayOf} rest={`${String(d.up)} up, ${String(d.down)} down`} />
      )}
      <BarPlot area title={low.value === 0 ? "It never fell below its best." : `At its lowest it was down ${below(low.value).slice(1)}, on ${dayOf(low.at)}.`} columns={under} value={below} mark={(v) => `${String(v).replace("-", "−")}%`} name={(i) => dayOf(under[i]?.at ?? 0)} rest="Below its best" />
    </div>
  );
}

/** More than two years of weeks are too narrow to point at. */
const MOST_DAYS = 740;
const dayWords = (best: number, day: { at: number } | undefined): string => (best === 0 || day === undefined ? "No day made money." : `The best day was ${dayOf(day.at)}, ${dollars(best)}.`);
