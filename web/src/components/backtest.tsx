import type { ReactNode } from "react";
import type { Backtest, Match } from "../api/schemas.js";
import type { TradeMark } from "../domain/prices.js";
import { Corridor, type ToneLine } from "./corridor.js";
import { Badge, Signed } from "./ui.js";

// One backtest on one tier: its equity between the limits, its trades on the price, its numbers.
// Shown by the playbook builder and by the card in agent chat.

export const pct = (bps: number): string => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
export const money = (v: string): string => `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: v.endsWith(".00") ? 0 : 2 })}`;

export const VERDICT: Record<Match["tiers"][number]["result"]["verdict"], { label: string; tone: "gain" | "loss" | "neutral" | "accent" }> = {
  passed: { label: "Would have passed", tone: "gain" },
  target_banked: { label: "Hit the target, short on days", tone: "accent" },
  not_yet: { label: "Did not reach the target", tone: "neutral" },
  no_trades: { label: "Never traded", tone: "neutral" },
  breached: { label: "Would have breached", tone: "loss" },
};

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

/** `children` goes between the equity and the numbers: the price chart. */
export function BacktestView(props: { backtest: Backtest; children?: ReactNode }): ReactNode {
  const { program, policy, result } = props.backtest;
  const v = VERDICT[result.verdict];
  const lines: ToneLine[] = [
    { key: "target", label: "Target", value: Number(program.target), tone: "target" },
    { key: "yours", label: "Your stop", value: Number(program.your_drawdown_floor), tone: "yours" },
    { key: "program", label: "Account ends", value: Number(program.program_drawdown_floor), tone: "program" },
  ];
  const facts: [string, ReactNode][] = [
    ["Result", <Signed key="r" value={result.net_pnl} text={money(result.net_pnl.replace("-", ""))} />],
    ["Trades", `${String(result.trades)}, ${String(result.wins)} won`],
    ["Worst day", `${pct(result.worst_day_bps)} of ${pct(program.daily_loss_bps)}`],
    ["Worst drawdown", `${pct(result.worst_drawdown_bps)} of ${pct(program.max_drawdown_bps)}`],
    ["Trading days", `${String(result.trading_days)}, needs ${String(program.min_trading_days)}`],
    ["Guardrail pauses", String(result.guardrail_pauses)],
  ];
  return (
    <section aria-labelledby="res-h">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 id="res-h" className="display text-[24px] leading-7">
          {v.label}
        </h2>
        <Badge tone={v.tone}>{program.name}</Badge>
        <Badge>Simulated</Badge>
      </div>
      <Corridor points={result.curve.map((c) => ({ at: c.at, equity: Number(c.equity) }))} lines={lines} height={320} label={`Backtest equity on ${program.name}: ends at ${money(result.final_equity)}`} />
      {props.children === undefined ? null : <div className="mt-8">{props.children}</div>}
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 sm:grid-cols-3">
        {facts.map(([k, val]) => (
          <div key={k}>
            <dt className="text-[12px] text-text-2">{k}</dt>
            <dd className="text-[15px] font-medium num">{val}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[13px] text-text-2">
        Your guardrails stop the day at {pct(policy.daily_stop_bps)} and the run at {pct(policy.drawdown_stop_bps)}, inside the program&rsquo;s {pct(program.daily_loss_bps)} and {pct(program.max_drawdown_bps)}. Past prices say nothing certain about the next ones.
      </p>
    </section>
  );
}
