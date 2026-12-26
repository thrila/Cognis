import { useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Stage } from "../components/stage.js";
import { Button, Failure, Loading } from "../components/ui.js";
import { barMs } from "../domain/prices.js";
import { TIMEFRAMES } from "../domain/playbook.js";
import { useDownload } from "../hooks/actions.js";
import { useMarkets, useStored } from "../hooks/queries.js";
import { PricePanel } from "./PricePanel.js";

// Market data: any venue market as a chart, and the bars Cognis has stored as files.

const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const SHOWN = 300;

export function DataPage(): ReactNode {
  const markets = useMarkets("all");
  const stored = useStored("all");
  const download = useDownload();
  const [symbol, setSymbol] = useState("SOL");
  const [timeframe, setTimeframe] = useState("1h");
  const [opened] = useState(() => Date.now());
  const symbols = markets.state === "ready" ? markets.data.map((m) => m.symbol) : [symbol];
  const series = stored.state === "ready" ? stored.data.series.filter((s) => s.symbol === symbol) : [];
  return (
    <div className="screen">
      <Stage
        seed={6}
        title="The prices you are tested on."
        actions={
          <>
          <select aria-label="Market" className="field !w-auto" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
            {symbols.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select aria-label="Bars" className="field !w-auto" value={timeframe} onChange={(e) => setTimeframe(e.target.value)}>
            {TIMEFRAMES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </>
        }
      >
        Every market the venue trades, on 5-minute to 4-hour bars. Yours to look through or take away as CSV.
      </Stage>
      <PricePanel title={symbol} symbol={symbol} timeframe={timeframe} from={opened - SHOWN * barMs(timeframe)} to={null} height={420} live />
      <section aria-labelledby="st-h">
        <h2 id="st-h" className="text-[17px] font-semibold">
          Stored {symbol} bars
        </h2>
        {stored.state === "loading" ? <Loading label="Loading what is stored" rows={3} /> : null}
        {stored.state === "error" ? <Failure what="What is stored" error={stored.error} retry={stored.retry} /> : null}
        {stored.state === "ready" ? (
          <>
            <p className="mt-1 max-w-2xl text-text-2">
              Cognis saves the venue&rsquo;s bars a few pages a minute, working back to where its history begins. {stored.data.bars.toLocaleString("en-US")} bars so far, across {new Set(stored.data.series.map((s) => s.symbol)).size} markets.
            </p>
            {series.length === 0 ? (
              <p className="mt-4 border-y border-border py-4">None for {symbol} yet. They will appear here as they are saved.</p>
            ) : (
              <ul className="mt-4 divide-y divide-border border-y border-border">
                {series.map((s) => (
                  <li key={s.timeframe} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                    <span className="font-medium">{TIMEFRAMES.find((t) => t.value === s.timeframe)?.label ?? s.timeframe}</span>
                    <span className="text-text-2 num">
                      {s.bars.toLocaleString("en-US")} bars, {day(s.first)} to {day(s.last)}
                    </span>
                    <Button kind="secondary" icon={Download} disabled={download.busy} onClick={() => void download.run(s.symbol, s.timeframe)}>
                      CSV
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {download.error === null ? null : (
              <p role="alert" className="mt-2 text-loss">
                {download.error.message} {download.error.fix ?? ""}
              </p>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
