import { useState, type ReactNode } from "react";
import { bodyOf, type Draft } from "../domain/strategy-file.js";
import { useInspection } from "../hooks/queries.js";
import { Segmented } from "../components/controls.js";
import { InspectionView } from "../components/inspection.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { Failure, Skeleton } from "../components/ui.js";

// The file on a chart, under the text it came from.

/** `draft` is the last version of the file that could be read. */
export function InspectPanel(props: { draft: Draft; universe: readonly string[] }): ReactNode {
  const [market, setMarket] = useState<string | null>(null);
  const symbol = props.universe.find((s) => s === market) ?? props.universe[0] ?? "";
  const res = useInspection(JSON.stringify({ draft: bodyOf(props.draft), symbol }));
  const x = res.state === "ready" ? res.data : null;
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
      {x === null ? null : <InspectionView x={x} Chart={PriceChart} />}
    </section>
  );
}
