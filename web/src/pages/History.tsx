import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, PenLine, RotateCw } from "lucide-react";
import type { History, KeptTest, Stage } from "../api/schemas.js";
import { BacktestView, marksOf, money, VERDICT } from "../components/backtest.js";
import { CheckOutcome } from "../components/check-outcome.js";
import { Problem } from "../components/controls.js";
import { Badge, Button, Failure, Loading, Signed } from "../components/ui.js";
import { STAGE_WORDS } from "../domain/steps.js";
import { strategyPath } from "../domain/venue.js";
import { useReplay } from "../hooks/actions.js";
import { useHistory, useTest } from "../hooks/queries.js";
import { PricePanel } from "./PricePanel.js";

// Every version of a strategy and the backtests each one had. Reading and replaying change nothing;
// changing anything starts the next version (SPEC.md "Locked phases").

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const TONE: Readonly<Record<Stage, "gain" | "loss" | "accent" | undefined>> = { test: undefined, validating: "accent", failed: "loss", paper: "gain", live: "gain" };

/** `stamp` changes when a test was just added, so the list loads again. */
export function HistoryPanel(props: { id: string; version: number; stamp: string }): ReactNode {
  const history = useHistory(props.id);
  const [open, setOpen] = useState<string | null>(null);
  const refresh = history.state === "ready" ? history.refresh : null;
  const { stamp } = props;
  const [seen, setSeen] = useState(stamp);
  useEffect(() => {
    if (seen === stamp || refresh === null) return;
    setSeen(stamp);
    refresh();
  }, [seen, stamp, refresh]);
  if (open !== null) return <OpenTest key={open} id={open} back={() => setOpen(null)} />;
  return (
    <section aria-labelledby="hist-h">
      <h2 id="hist-h" className="section-h">
        History
      </h2>
      {history.state === "loading" ? <Loading label="Loading the history" rows={3} /> : null}
      {history.state === "error" ? <Failure what="The history" error={history.error} retry={history.retry} /> : null}
      {history.state === "ready" ? (
        <ol className="grid gap-6">
          {history.data.versions.map((v) => (
            <VersionTests key={v.version} id={props.id} v={v} here={v.version === props.version} open={setOpen} />
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function VersionTests(props: { id: string; v: History["versions"][number]; here: boolean; open: (test: string) => void }): ReactNode {
  const { v } = props;
  const tone = TONE[v.stage];
  return (
    <li>
      <div className="flex flex-wrap items-center gap-3 pb-2">
        <h3 className="font-semibold">Version {v.version}</h3>
        <Badge {...(tone === undefined ? {} : { tone })}>{STAGE_WORDS[v.stage]}</Badge>
        <span className="mr-auto text-note text-text-2">{WHEN.format(v.created_at)}</span>
        {props.here ? <span className="text-note text-text-2">Open now</span> : <Button kind="ghost" icon={PenLine} href={`${strategyPath(`${props.id}@${String(v.version)}`)}?step=build`}>Work from this</Button>}
      </div>
      {v.tests.length === 0 ? (
        <p className="border-y border-border py-3 text-text-2">No backtests kept.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {v.tests.map((t) => (
            <li key={t.id}>
              <TestRow t={t} open={props.open} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function TestRow(props: { t: KeptTest; open: (test: string) => void }): ReactNode {
  const { t } = props;
  return (
    <button type="button" className="history-row" onClick={() => props.open(t.id)}>
      <span>
        <span className="num">{WHEN.format(t.at)}</span>
        {t.times > 1 ? <span className="text-text-2 num"> · run {t.times} times</span> : null}
      </span>
      <span className="text-text-2">
        <span className="capitalize">{t.program}</span> · <span className="num">{t.trades}</span> trades
      </span>
      <span className="text-text-2">{VERDICT[t.verdict].label}</span>
      <Signed value={t.net_pnl} text={money(t.net_pnl.replace("-", ""))} />
    </button>
  );
}

function OpenTest(props: { id: string; back: () => void }): ReactNode {
  const test = useTest(props.id);
  const replay = useReplay();
  const back = (
    <Button kind="ghost" icon={ArrowLeft} onClick={props.back}>
      All tests
    </Button>
  );
  if (test.state === "loading") return <Loading label="Opening the test" rows={6} />;
  if (test.state === "error")
    return (
      <div className="grid justify-items-start gap-4">
        {back}
        <Failure what="This test" error={test.error} retry={test.retry} />
      </div>
    );
  const b = test.data;
  const t = b.test;
  const busiest = b.markets.reduce((x, m) => (m.trades > x.trades ? m : x), b.markets[0] ?? { symbol: b.universe[0] ?? "", trades: 0 }).symbol;
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        {back}
        <span className="mr-auto text-text-2">
          Version {t.playbook.split("@")[1]}, {WHEN.format(t.at)}
        </span>
        {t.replayable ? (
          <Button kind="primary" icon={RotateCw} busy={replay.busy} onClick={() => void replay.run(t.id)}>
            Replay it
          </Button>
        ) : (
          <span className="text-note text-text-2">Too long to replay</span>
        )}
      </div>
      <Problem error={replay.error} />
      {replay.result === null || replay.busy ? null : <CheckOutcome r={replay.result} />}
      <BacktestView backtest={b}>
        <PricePanel title={`${busiest}, where it traded`} symbol={busiest} timeframe={b.timeframe} from={b.result.from} to={b.result.to} marks={marksOf(b.result.recent_trades.filter((x) => x.symbol === busiest))} />
      </BacktestView>
    </div>
  );
}
