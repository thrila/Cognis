import type { ReactNode } from "react";
import { StrategyLogView } from "../components/log.js";
import { Failure, Skeleton } from "../components/ui.js";
import { usePolling } from "../hooks/data.js";
import { useLog } from "../hooks/queries.js";

/** The log of one run, read again while it runs. */
export function LogPanel(props: { run: string; live: boolean; unit: string }): ReactNode {
  const res = useLog(props.run);
  usePolling(res, props.live, 10_000);
  if (res.state === "loading") return <Skeleton className="h-40 w-full" />;
  if (res.state === "error") return <Failure what="The log" error={res.error} retry={res.retry} />;
  return <StrategyLogView steps={res.data.steps} signals={res.data.signals} unit={props.unit} empty={props.live ? "Nothing yet. Each signal and what it led to will appear here." : "Nothing was logged in this run."} />;
}
