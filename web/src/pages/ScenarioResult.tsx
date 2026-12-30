import { useEffect, useRef, type ReactNode } from "react";
import type { ScenarioRun } from "../api/schemas.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { ScenarioView } from "../components/scenario-view.js";

/** A scenario's answer, brought into view when it arrives. */
export function ScenarioResult(props: { r: ScenarioRun }): ReactNode {
  const { r } = props;
  const top = useRef<HTMLDivElement>(null);
  // Braces matter: newer Chrome returns a promise from scrollIntoView, which React would call as a cleanup.
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [r]);
  return (
    <div ref={top} className="scroll-mt-20">
      <ScenarioView r={r} Chart={PriceChart} />
    </div>
  );
}
