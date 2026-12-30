import { hasTarget } from "../domain/runway.js";
import type { ReactNode } from "react";
import type { Backtest, Match } from "../api/schemas.js";
import type { TradeMark } from "../domain/prices.js";
import { ResultCharts } from "./result-charts.js";
import { Corridor, type ToneLine } from "./corridor.js";
import { Badge, Signed } from "./ui.js";

// One backtest on one tier: its equity between the limits, its trades on the price, its numbers.
// Shown by the playbook builder and by the card in agent chat.

export const pct = (bps: number): string => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
export const money = (v: string): string => `${Number(v) < 0 ? "-" : ""}$${Math.abs(Number(v)).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: v.endsWith(".00") ? 0 : 2 })}`;

export const VERDICT: Record<Match["tiers"][number]["result"]["verdict"], { label: string; tone: "gain" | "loss" | "neutral" | "accent" }> = {
  passed: { label: "Would have passed", tone: "gain" },
  target_banked: { label: "Hit the target, short on days", tone: "accent" },
  not_yet: { label: "Did not reach the target", tone: "neutral" },
  no_trades: { label: "Never traded", tone: "neutral" },
  breached: { label: "Would have breached", tone: "loss" },
};

const REGIME = { rising: "Rising market", falling: "Falling market", sideways: "Sideways market" } as const;
const day = (at: number): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** What the test ran on, and whether it only works in one kind of market. */
function Evidence(props: { b: Backtest }): ReactNode {
  const { data, regimes } = props.b;
  return (
    <div className="mt-6 grid gap-6 border-t border-border pt-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div>
        <h3 className="font-semibold">Data</h3>
        <p className="mt-1 num">
          {data.bars.toLocaleString("en-US")} bars, {day(data.from)} to {day(data.to)}
        </p>
        <p className={data.missing === 0 ? "text-text-2" : "text-warn"}>{data.missing === 0 ? "No bars missing" : `${String(data.missing)} bars missing`}</p>
        <p className="text-text-2">The newest fifth is kept back for validation.</p>
      </div>
      <div>
        <h3 className="font-semibold">By market</h3>
        <ul className="mt-1 divide-y divide-border">
          {regimes.map((r) => (
            <li key={r.regime} className="grid grid-cols-[1fr_auto_88px] gap-3 py-1.5">
              <span>{REGIME[r.regime]}</span>
              <span className="text-text-2 num">
                {r.wins} of {r.trades} won
              </span>
              {r.trades === 0 ? <span className="text-right text-text-2">None</span> : <Signed value={r.pnl} text={money(r.pnl.replace("-", ""))} className="text-right" />}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const cents = (v: string): string => `${v.startsWith("-") ? "-" : "+"}$${Math.abs(Number(v)).toFixed(0)}`;
/** Where each trade went in and came out. */
export const marksOf = (trades: Backtest["result"]["recent_trades"]): TradeMark[] =>
  trades.flatMap((t): TradeMark[] => {
    const side = t.side === "short" ? "short" : "long";
    return [
      { at: t.opened_at, kind: "in", side, text: side === "long" ? "Buy" : "Short" },
      { at: t.closed_at, kind: "out", side, text: cents(t.pnl), good: !t.pnl.startsWith("-") },
    ];
  });

/** `brief`: the screen already says the verdict and the numbers. `children` goes between the equity and the numbers: the price chart. */
export function BacktestView(props: { backtest: Backtest; children?: ReactNode; brief?: boolean }): ReactNode {
  const { program, result } = props.backtest;
  const stopped = result.verdict === "not_yet" && Number(result.final_equity) <= Number(program.your_drawdown_floor) * 1.0005;
  const v = stopped ? { label: "Stopped at your loss limit", tone: "loss" as const } : VERDICT[result.verdict];
  const lines: ToneLine[] = [
    ...(hasTarget(Number(program.account_size), Number(program.target)) ? [{ key: "target", label: "Target", value: Number(program.target), tone: "target" as const }] : []),
    { key: "yours", label: "Your stop", value: Number(program.your_drawdown_floor), tone: "yours" },
    { key: "program", label: "Account ends", value: Number(program.program_drawdown_floor), tone: "program" },
  ];
  const facts: [string, ReactNode][] = [
    ["Result", <Signed key="r" value={result.net_pnl} text={money(result.net_pnl.replace("-", ""))} />],
    ["Trades", `${String(result.trades)}, ${String(result.wins)} won`],
    ["Worst day", `${pct(result.worst_day_bps)} of ${pct(program.daily_loss_bps)}`],
    ["Most below the start", `${pct(result.worst_drawdown_bps)} of ${pct(program.max_drawdown_bps)}`],
    ["Trading days", `${String(result.trading_days)}, needs ${String(program.min_trading_days)}`],
    ["Guardrail pauses", String(result.guardrail_pauses)],
  ];
  return (
    <section aria-label={`Backtest on ${program.name}`}>
      {props.brief === true ? (
        <h3 className="section-h">Your account, day by day</h3>
      ) : (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="display text-big leading-7">{v.label}</h2>
          <Badge tone={v.tone}>{program.name}</Badge>
          <Badge>Simulated</Badge>
        </div>
      )}
      {props.backtest.not_tested === undefined ? null : <p className="mb-4 text-small text-text-2">{props.backtest.not_tested}</p>}
      <Corridor points={result.curve.map((c) => ({ at: c.at, equity: Number(c.equity) }))} lines={lines} height={320} label={`Backtest equity on ${program.name}: ends at ${money(result.final_equity)}`} />
      <ResultCharts result={result} />
      {props.children === undefined ? null : <div className="mt-8">{props.children}</div>}
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 sm:grid-cols-3">
        {facts.map(([k, val]) => (
          <div key={k}>
            <dt className="text-small text-text-2">{k}</dt>
            <dd className="text-lead font-medium num">{val}</dd>
          </div>
        ))}
      </dl>
      <Evidence b={props.backtest} />
    </section>
  );
}
