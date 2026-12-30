import { Check, Download, Fingerprint, RotateCw, TriangleAlert, Upload } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { Backtest } from "../api/schemas.js";
import { tradesCsv } from "../domain/optimise.js";
import { readRecord, useCheckRecord, useDownload } from "../hooks/actions.js";
import { saveFile } from "../platform/files.js";
import { money } from "../components/backtest.js";
import { Problem } from "../components/controls.js";
import { Link } from "../components/shell.js";
import { Button, cx } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";

// A backtest anyone can check: what names it, what it was made of, and running it again.

function Outcome(props: { check: ReturnType<typeof useCheckRecord> }): ReactNode {
  const r = props.check.result;
  if (props.check.error !== null) return <Problem error={props.check.error} />;
  if (r === null || props.check.busy) return null;
  const parts: [string, boolean][] = [
    ["Record", r.record_whole],
    ...r.bars.map((b): [string, boolean] => [`${b.symbol} prices`, b.same]),
    [`${String(r.now.trades)} trades and the result`, r.result_same],
  ];
  return (
    <div role="status" className={cx("check-outcome", r.same && "is-same")}>
      <p className="flex items-center gap-2 text-lead font-medium">
        {r.same ? <Check size={18} aria-hidden /> : <TriangleAlert size={18} aria-hidden />}
        {r.same ? "The same" : "Not the same"}
      </p>
      <p className="mt-1 text-text-2">{r.why}</p>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {parts.map(([name, same]) => (
          <li key={name} className={cx("flex items-center gap-1.5", same ? "text-text-2" : "text-warn")}>
            {same ? <Check size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}
            {name}
            <span className="sr-only">{same ? "the same" : "not the same"}</span>
          </li>
        ))}
      </ul>
      {r.result_same ? null : (
        <p className="mt-3 num">
          Recorded: {money(r.then.net_pnl)} over {r.then.trades} trades. Now: {money(r.now.net_pnl)} over {r.now.trades}.
        </p>
      )}
    </div>
  );
}

export function RecordPanel(props: { backtest: Backtest }): ReactNode {
  const { fingerprint, record, timeframe } = props.backtest;
  const check = useCheckRecord();
  const prices = useDownload();
  if (record === undefined || fingerprint === undefined) return null;
  const name = `cognis-backtest-${fingerprint.slice(0, 8)}`;
  return (
    <section aria-labelledby="rec-h" className="glass-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id="rec-h" className="flex items-center gap-2 text-lead font-medium">
            <Fingerprint size={18} aria-hidden /> Check this backtest
          </h3>
          <p className="mt-1 break-all font-mono text-small text-text-2">{fingerprint}</p>
        </div>
        <Button kind="secondary" icon={RotateCw} busy={check.busy} onClick={() => void check.run(record)}>
          Run it again and compare
        </Button>
      </div>
      <Outcome check={check} />
      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button kind="ghost" icon={Download} onClick={() => saveFile(`${name}.json`, new Blob([JSON.stringify(record, null, 2)], { type: "application/json" }))}>
          Record
        </Button>
        <Button kind="ghost" icon={Download} onClick={() => saveFile(`${name}-trades.csv`, new Blob([tradesCsv(record.result.trades)], { type: "text/csv" }))}>
          {record.result.trades.length === 1 ? "1 trade" : `${String(record.result.trades.length)} trades`}
        </Button>
        {record.bars.map((b) => (
          <Button key={b.symbol} kind="ghost" disabled={prices.busy} onClick={() => void prices.run(b.symbol, timeframe, { from: b.from, to: b.to })}>
            <TokenLogo symbol={b.symbol} size={18} /> {b.symbol} prices
          </Button>
        ))}
      </div>
      <Problem error={prices.error} />
      <p className="mt-3 text-note text-text-2">
        The record holds your strategy file: share it only with people who may read it. They can check it <Link to="/app/check" className="link-accent">here</Link>.
      </p>
    </section>
  );
}

/** Someone else's record, from a file. */
export function CheckFile(): ReactNode {
  const id = useId();
  const check = useCheckRecord();
  const [bad, setBad] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const read = async (file: File): Promise<void> => {
    setName(file.name);
    setBad(null);
    let json: unknown = null;
    try {
      if (file.size <= 5_000_000) json = JSON.parse(await file.text());
    } catch {
      // Said below, with every other file that is not a record.
    }
    const record = readRecord(json);
    if (record !== null) await check.run(record);
    else setBad(`${file.name} is not a backtest record.`);
  };
  return (
    <div className="grid max-w-2xl gap-5">
      <label htmlFor={id} className="drop-file" aria-busy={check.busy}>
        <Upload size={22} aria-hidden />
        <span className="text-lead font-medium">{check.busy ? "Running it again" : "Choose a record"}</span>
        <span className="text-text-2">{name ?? "The .json file saved from a backtest"}</span>
        <input
          id={id}
          type="file"
          accept="application/json,.json"
          disabled={check.busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file !== undefined) void read(file);
          }}
        />
      </label>
      {bad === null ? <Outcome check={check} /> : <p role="alert" className="text-warn">{bad}</p>}
    </div>
  );
}
