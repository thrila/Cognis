import { useMemo, type ReactNode } from "react";
import { PriceChart } from "../components/price-chart-lazy.js";
import type { PriceLevel } from "../components/price-chart.js";
import { Failure, Loading } from "../components/ui.js";
import { barsFor, placeMarks, priceText, type TradeMark } from "../domain/prices.js";
import { usePolling } from "../hooks/data.js";
import { useLive, useLiveBars } from "../hooks/live.js";
import { useChart } from "../hooks/queries.js";

// Garuda's prices over a span, with the trades made in it.

export function PricePanel(props: { title: string; symbol: string; timeframe: string; from: number; to: number | null; marks?: readonly TradeMark[]; levels?: readonly PriceLevel[]; live?: boolean; height?: number; roomy?: boolean; day?: boolean; circled?: readonly number[]; pick?: (time: number) => void }): ReactNode {
  const { symbol, timeframe, from, to } = props;
  // A running chart asks for a few bars more than it needs, so its key does not change each minute.
  const need = barsFor(from, to ?? Date.now(), timeframe);
  const bars = to === null ? Math.min(1_000, Math.ceil(need / 50) * 50) : need;
  const res = useChart(`${symbol} ${timeframe} ${String(bars)}${to === null ? "" : ` ${String(to)}`}${props.day === true ? " levels" : ""}`);
  const data = res.state === "ready" ? res.data : null;
  // A refresh that brought the same bars keeps the drawing, and wherever it was dragged to.
  const same = JSON.stringify(data?.candles.at(-1));
  const candles = useMemo(() => data?.candles ?? [], [data?.symbol, data?.timeframe, data?.candles.length, same]);
  const day = useMemo(() => data?.levels, [data?.symbol, data?.timeframe, data?.candles.length, same]);
  const streamed = useLiveBars(symbol, timeframe, props.live === true);
  const live = useLive();
  // While prices are streamed, only bars that closed are missing, and those can wait.
  usePolling(res, props.live === true, live ? 60_000 : 20_000);
  if (res.state === "loading") return <Loading label="Loading prices" rows={7} shape="chart" />;
  if (res.state === "error") return <Failure what="The price chart" error={res.error} retry={res.retry} />;
  const first = candles[0];
  const last = candles.at(-1);
  const marks = props.marks ?? [];
  const hidden = marks.length - placeMarks(candles, marks).length;
  return (
    <PriceChart
      title={props.title}
      bars={candles}
      {...(props.marks === undefined ? {} : { marks: props.marks })}
      {...(props.levels === undefined ? {} : { levels: props.levels })}
      {...(props.height === undefined ? {} : { height: props.height })}
      day={props.day === true ? day : undefined}
      {...(props.circled === undefined ? {} : { circled: props.circled })}
      {...(props.pick === undefined ? {} : { pick: props.pick })}
      latest={props.live === true}
      streamed={streamed}
      live={live && streamed.length > 0}
      roomy={props.roomy === true}
      source={`Garuda, ${timeframe} bars.${hidden > 0 ? " Earlier trades are off the left edge." : ""} ${props.live === true ? "The newest bar is Phoenix's, where Garuda trades. " : ""}Drag to move, pinch or drag an axis to zoom.`}
      summary={first === undefined || last === undefined ? "No prices" : `${symbol} went from ${priceText(first[1])} to ${priceText(last[4])} over ${String(candles.length)} bars, with ${String(marks.filter((m) => m.kind === "in").length)} trades.`}
    />
  );
}
