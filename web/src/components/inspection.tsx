import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { DayLevels, Inspection } from "../api/schemas.js";
import { askWords, indexOf, quietWords, seenAt } from "../domain/inspect.js";
import { barTime, priceText } from "../domain/prices.js";
import { SliderField } from "./controls.js";
import type { PriceChartProps } from "./price-chart.js";

// A strategy file on real bars: its lines, the bars its signals were true on and where it would
// trade. Picking a bar shows what the file saw there. Used by the editor and by the card in chat,
// which bring their own chart (one loads it late, the other has it inside).

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export function InspectionView(props: { x: Inspection; Chart: ComponentType<PriceChartProps>; day?: DayLevels | undefined }): ReactNode {
  const { x, Chart } = props;
  const [name, setName] = useState<string | null>(null);
  const [time, setTime] = useState<number | null>(null);
  const signal = x.signals.find((s) => s.name === name) ?? null;
  const marks = useMemo(() => x.asks.map((a) => ({ at: a.time, kind: "in" as const, side: a.side, text: "" })), [x]);
  const picked = time === null ? x.candles.length - 1 : indexOf(x, time);
  const at = seenAt(x, picked < 0 ? x.candles.length - 1 : picked);
  if (at === null) return null;
  return (
    <div className="grid gap-4">
      {x.signals.length === 0 ? null : (
        <div role="group" aria-label="Show a signal" className="flex flex-wrap gap-2">
          {x.signals.map((s) => (
            <button key={s.name} type="button" className="chip" aria-pressed={s.name === name} onClick={() => setName(s.name === name ? null : s.name)}>
              {s.name} <span className="num text-text-2">{s.times.length}</span>
            </button>
          ))}
        </div>
      )}
      <Chart
        title={`${x.symbol}, ${x.timeframe}`}
        bars={x.candles}
        marks={marks}
        lines={x.plots}
        {...(signal === null ? {} : { spots: signal.times, spotName: signal.name })}
        pick={setTime}
        day={props.day}
        height={360}
        source={`Ends ${DAY.format(x.sealed_from)}. Newer bars stay sealed for the final test. Click a bar to see what the file saw.`}
        summary={`${x.symbol} over ${String(x.candles.length)} bars. The file would ask for a trade on ${String(x.asks.length)} of them.`}
      />
      <SliderField label="Bar" min={0} max={x.candles.length - 1} step={1} value={picked < 0 ? x.candles.length - 1 : picked} show={() => barTime(at.time)} change={(i) => setTime(x.candles[i]?.[0] ?? null)} />
      <dl className="inspect" aria-live="polite">
        <div>
          <dt>Close</dt>
          <dd className="num">{priceText(at.close)}</dd>
        </div>
        {at.values.map((v) => (
          <div key={v.label}>
            <dt>{v.label}</dt>
            <dd className="num">{v.value === null ? "Not yet" : priceText(v.value)}</dd>
          </div>
        ))}
        <div>
          <dt>Signals</dt>
          <dd>{at.signals.length === 0 ? "None" : at.signals.join(", ")}</dd>
        </div>
        <div>
          <dt>The file</dt>
          <dd className={at.ask === null ? "" : "text-accent-text"}>{askWords(at)}</dd>
        </div>
      </dl>
      {quietWords(x) === null ? null : <p className="text-note text-text-2">{quietWords(x)}</p>}
    </div>
  );
}
