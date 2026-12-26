import type { ReactNode } from "react";
import type { Program } from "../api/schemas.js";
import { cx } from "./ui.js";

// Garuda's tiers beside the guardrails Cognis runs inside them. Used on the public page, the
// home page and the account page, always from the live rules.

const pct = (bps: number): string => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
const money = (v: string): string => `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** One limit drawn as a bar: the program's allowance, and how much of it Cognis will use. */
function Limit(props: { yours: number; program: number }): ReactNode {
  return (
    <span className="block">
      <span className="num">
        <b className="font-medium text-accent-text">{pct(props.yours)}</b> <span className="text-text-2">of {pct(props.program)}</span>
      </span>
      <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-loss/30">
        <span className="block h-full rounded-full bg-accent-line" style={{ width: `${String((props.yours / props.program) * 100)}%` }} />
      </span>
    </span>
  );
}

/** Shown when Garuda did not answer and the rules are the last copy kept. */
export function KeptRules(props: { at: number }): ReactNode {
  return (
    <p role="status" className="mb-4 rounded-[10px] bg-warn/12 px-3 py-2 text-[14px] text-warn">
      Garuda is not answering. These are its rules as of {new Date(props.at).toLocaleString(undefined, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. Check them there before you pay.
    </p>
  );
}

export function ProgramTable(props: { programs: readonly Program[]; className?: string }): ReactNode {
  const rows: { name: string; cell: (p: Program) => ReactNode }[] = [
    { name: "Challenge fee", cell: (p) => <span className="num">{money(p.fee)}</span> },
    { name: "Profit target", cell: (p) => <span className="num">{pct(p.profit_target_bps)}</span> },
    { name: "Daily loss: we stop at", cell: (p) => <Limit yours={p.guardrails.daily_stop_bps} program={p.daily_loss_bps} /> },
    { name: "Drawdown: we stop at", cell: (p) => <Limit yours={p.guardrails.drawdown_stop_bps} program={p.max_drawdown_bps} /> },
    {
      name: "Best day: we pause at",
      cell: (p) =>
        p.guardrails.daily_profit_cap_bps === null || p.best_day_max_bps === null ? <span className="text-text-2">No rule</span> : <Limit yours={p.guardrails.daily_profit_cap_bps} program={(p.profit_target_bps * p.best_day_max_bps) / 10_000} />,
    },
    { name: "Risk per trade", cell: (p) => <span className="num">{pct(p.guardrails.risk_per_trade_bps)} at most</span> },
    { name: "Trading days", cell: (p) => <span className="num">{p.min_trading_days} at least</span> },
    { name: "You keep", cell: (p) => <span className="num">{pct(p.profit_split_bps)}</span> },
  ];
  return (
    <>
      <div className={cx("hidden overflow-x-auto md:block", props.className)}>
        <table className="w-full min-w-[760px] table-fixed text-left text-[14px]">
          <caption className="sr-only">Challenge tiers and the guardrails Cognis applies inside each</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="w-[190px] py-3 font-normal text-text-2">
                Account
              </th>
              {props.programs.map((p) => (
                <th key={p.id} scope="col" className="px-3 py-3 align-bottom font-semibold">
                  <span className="block text-[13px] font-medium text-text-2">{p.name}</span>
                  <span className="display text-[22px]">{money(p.account_size)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-b border-border">
                <th scope="row" className="py-3 pr-3 font-normal text-text-2">
                  {r.name}
                </th>
                {props.programs.map((p) => (
                  <td key={p.id} className="px-3 py-3 align-top">
                    {r.cell(p)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-border border-y border-border md:hidden">
        {props.programs.map((p) => (
          <li key={p.id}>
            <details className="group">
              <summary className="flex cursor-pointer items-baseline justify-between gap-3 py-4">
                <span>
                  <span className="display text-[20px]">{money(p.account_size)}</span> <span className="text-text-2">{p.name}</span>
                </span>
                <span className="text-text-2">{money(p.fee)} fee</span>
              </summary>
              <dl className="grid grid-cols-2 gap-4 pb-5 text-[14px]">
                {rows.slice(1).map((r) => (
                  <div key={r.name}>
                    <dt className="mb-0.5 text-[12px] text-text-2">{r.name}</dt>
                    <dd>{r.cell(p)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}
