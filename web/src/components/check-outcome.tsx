import { Check, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { RecordCheck } from "../api/schemas.js";
import { money } from "./backtest.js";
import { cx } from "./ui.js";

/** Whether a recorded backtest came out the same when it was run again, and which part did not. */
export function CheckOutcome(props: { r: RecordCheck }): ReactNode {
  const { r } = props;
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
