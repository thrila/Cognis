import { lazy, Suspense, type ReactNode } from "react";
import type { BarPlotProps } from "./bar-plot.js";

const Drawn = lazy(() => import("./bar-plot.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps Chart.js out of the workspace's first load

export function BarPlot(props: BarPlotProps): ReactNode {
  return (
    <Suspense fallback={<div className="animate-pulse rounded-card bg-text/5" style={{ height: (props.height ?? 190) + 31 }} />}>
      <Drawn {...props} />
    </Suspense>
  );
}
