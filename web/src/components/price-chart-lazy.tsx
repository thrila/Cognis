import { lazy, Suspense, type ReactNode } from "react";
import type { PriceChartProps } from "./price-chart.js";

const Drawn = lazy(() => import("./price-chart.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the chart library out of the workspace's first load

export function PriceChart(props: PriceChartProps): ReactNode {
  return (
    <Suspense fallback={<div className="animate-pulse rounded-[10px] bg-text/5" style={{ height: (props.height ?? 320) + 60 }} />}>
      <Drawn {...props} />
    </Suspense>
  );
}
