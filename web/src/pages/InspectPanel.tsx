import { useMemo, useState, type ReactNode } from "react";
import { bodyOf, type Draft } from "../domain/strategy-file.js";
import { askWords, indexOf, quietWords, seenAt } from "../domain/inspect.js";
import { priceText } from "../domain/prices.js";
import { useInspection } from "../hooks/queries.js";
import { Segmented, SliderField } from "../components/controls.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { Failure, Skeleton } from "../components/ui.js";

// The file on a chart, under the text it came from: its lines, the bars its signals were true on
// and where it would trade. Clicking a bar shows what the file saw there.

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** `draft` is the last version of the file that could be read. */
export function InspectPanel(props: { draft: Draft; universe: readonly string[] }): ReactNode {
  const [market, setMarket] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [time, setTime] = useState<number | null>(null);
  const symbol = props.universe.find((s) => s === market) ?? props.universe[0] ?? "";
  const res = useInspection(JSON.stringify({ draft: bodyOf(props.draft), symbol }));
  const x = res.state === "ready" ? res.data : null;
  const signal = x?.signals.find((s) => s.name === name) ?? null;
  const marks = useMemo(() => (x?.asks ?? []).map((a) => ({ at: a.time, kind: "in" as const, side: a.side, text: "" })), [x]);
  const picked = x === null ? -1 : time === null ? x.candles.length - 1 : indexOf(x, time);
  const at = x === null ? null : seenAt(x, picked < 0 ? x.candles.length - 1 : picked);
  return (
    <section className="panel grid gap-4" aria-labelledby="ins-h">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="ins-h" className="text-large font-semibold">
          On the chart
        </h2>
        {props.universe.length < 2 ? null : <Segmented label="Market" value={symbol} options={props.universe.map((s) => ({ value: s, label: s }))} change={setMarket} />}
      </div>
      {res.state === "loading" ? <Skeleton className="h-80 w-full" /> : null}
      {res.state === "error" ? <Failure what="The chart" error={res.error} retry={res.retry} /> : null}
      {x === null || at === null ? null : (
        <>
          {x.signals.length === 0 ? null : (
            <div role="group" aria-label="Show a signal" className="flex flex-wrap gap-2">
              {x.signals.map((s) => (
                <button key={s.name} type="button" className="chip" aria-pressed={s.name === name} onClick={() => setName(s.name === name ? null : s.name)}>
                  {s.name} <span className="num text-text-2">{s.times.length}</span>
                </button>
              ))}
            </div>
          )}
          <PriceChart
            title={`${symbol}, ${x.timeframe}`}
            bars={x.candles}
            marks={marks}
            lines={x.plots}
            {...(signal === null ? {} : { spots: signal.times })}
            pick={setTime}
            height={360}
            source={`Ends ${DAY.format(x.sealed_from)}. Newer bars stay sealed for the final test. Click a bar to see what the file saw.`}
            summary={`${symbol} over ${String(x.candles.length)} bars. The file would ask for a trade on ${String(x.asks.length)} of them.`}
          />
          <SliderField label="Bar" min={0} max={x.candles.length - 1} step={1} value={picked < 0 ? x.candles.length - 1 : picked} show={() => `${WHEN.format(at.time)} UTC`} change={(i) => setTime(x.candles[i]?.[0] ?? null)} />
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
        </>
      )}
    </section>
  );
}
