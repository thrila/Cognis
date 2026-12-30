import { useRef, type ReactNode } from "react";
import { FlaskConical } from "lucide-react";
import type { FileInfo } from "../api/schemas.js";
import { Segmented } from "../components/controls.js";
import { Button, Skeleton } from "../components/ui.js";
import { FileCard, Reference, Variables } from "./FileCard.js";
import { InspectPanel } from "./InspectPanel.js";
import { UniversePicker } from "./UniversePicker.js";
import { TIMEFRAMES, withTimeframe, withUniverse, type Draft } from "../domain/strategy-file.js";
import type { useCheck } from "../hooks/actions.js";
import { useLanguage } from "../hooks/queries.js";

// The first step: the strategy file on the left, and what can be changed without touching code on
// the right. Markets and bars are written into the file; variables are passed to it.

const MAX_UNIVERSE = 6;

export function BuildStep(props: { draft: Draft; check: ReturnType<typeof useCheck>; busy: boolean; change: (d: Draft) => void; test: () => void; locked: boolean; guards: ReactNode }): ReactNode {
  const { draft, check } = props;
  const good = check.good;
  const bad = check.at?.valid === false ? (check.at.issues[0] ?? null) : null;
  const info = good?.file ?? null;
  // The chart keeps the last file that could be read while the next one is being typed.
  const last = useRef<Draft | null>(null);
  if (check.fresh && check.at?.valid === true) last.current = draft;
  const seen = last.current;
  const lang = useLanguage("all");
  const source = (text: string): void => props.change({ ...draft, source: text });
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <FileCard draft={draft} check={check} change={source} said={info === null ? null : reads(info)} />
        <aside className="grid gap-4 lg:sticky lg:top-16">
          <div className="panel grid gap-6">
            <div>
              <h2 className="mb-3 text-lead font-semibold">Markets</h2>
              {good === null ? <Skeleton className="h-9 w-full" /> : <UniversePicker value={good.universe} most={MAX_UNIVERSE} change={(m) => source(withUniverse(draft.source, m))} />}
            </div>
            <div>
              <h2 className="mb-3 text-lead font-semibold">Bars</h2>
              <Segmented label="Bars" value={good?.timeframe ?? ""} options={TIMEFRAMES.map((t) => ({ value: t.value, label: t.value }))} change={(t) => source(withTimeframe(draft.source, t))} />
            </div>
            {info === null || info.params.length === 0 ? null : <Variables params={info.params} draft={draft} change={props.change} />}
            {props.locked ? (
              <p className="text-text-2">Change anything to start the next version.</p>
            ) : (
              <Button kind="primary" size="large" icon={FlaskConical} busy={props.busy} disabled={bad !== null} onClick={props.test}>
                Run the backtest
              </Button>
            )}
          </div>
        </aside>
      </div>
      {seen === null || good === null ? null : <InspectPanel draft={seen} universe={good.universe} />}
      {props.guards}
      <Reference text={lang.state === "ready" ? lang.data.language : null} />
    </div>
  );
}

const reads = (f: FileInfo): string => `Reads ${String(f.lookback_bars + 1)} bars. ${f.sides.length === 2 ? "Goes long and short" : f.sides[0] === "short" ? "Goes short" : "Goes long"}, risking ${String(f.risk_per_trade_pct)}% a trade.`;
