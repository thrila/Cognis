import type { ReactNode } from "react";
import type { Board } from "../api/schemas.js";
import { pathOf } from "../domain/corridor.js";
import { Signed } from "./ui.js";

// The leaderboard's rows: public page, workspace and agent chat.

export type Entry = Board["entries"][number];
const r = (v: number): string => `${Math.abs(v).toFixed(2)}R`;

function Spark(props: { curve: Entry["curve"] }): ReactNode {
  const v = props.curve.map((c) => c.bps);
  if (v.length < 2) return null;
  const low = Math.min(0, ...v);
  const high = Math.max(1, ...v);
  const y = (b: number): number => 95 - ((b - low) / (high - low)) * 90;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="h-12 w-full">
      <line x1="0" x2="100" y1={y(0)} y2={y(0)} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
      <path d={pathOf(v.map((b, i) => ({ x: (i / (v.length - 1)) * 100, y: y(b) })))} fill="none" stroke="var(--accent-line)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function BoardList(props: { entries: readonly Entry[]; action?: (e: Entry) => ReactNode }): ReactNode {
  return (
    <ol className="divide-y divide-border border-y border-border">
      {props.entries.map((e) => (
        <li key={e.id} className="grid gap-x-8 gap-y-4 py-6 sm:grid-cols-[auto_1.4fr_1fr] lg:grid-cols-[auto_1.5fr_0.8fr_1.4fr_auto]">
          <span className="display text-[32px] leading-9 text-text-2 num">{e.rank}</span>
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold leading-6 [overflow-wrap:anywhere]">{e.title}</h3>
            <p className="text-text-2">
              {e.author} · {e.symbol} · {e.timeframe} bars
            </p>
            {e.about === "" ? null : <p className="mt-2 max-w-md text-[14px] leading-5 [overflow-wrap:anywhere]">{e.about}</p>}
          </div>
          <Spark curve={e.curve} />
          <dl className="grid grid-cols-3 gap-x-4 gap-y-2 text-[14px] sm:col-start-2 sm:col-end-4 lg:col-auto">
            <div>
              <dt className="text-[12px] text-text-2">Per trade</dt>
              <dd>
                <Signed value={String(e.test.expectancy_r)} text={r(e.test.expectancy_r)} />
              </dd>
              <dd className="text-[12px] text-text-2">{e.test.trades} test trades</dd>
            </div>
            <div>
              <dt className="text-[12px] text-text-2">Sealed piece</dt>
              <dd>
                <Signed value={String(e.sealed.expectancy_r)} text={r(e.sealed.expectancy_r)} />
              </dd>
              <dd className="text-[12px] text-text-2">{e.times_sealed_piece_played === 1 ? "first try" : `after ${String(e.times_sealed_piece_played)} tries`}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-text-2">On paper since</dt>
              <dd>{e.paper.closed_trades === 0 ? "Nothing yet" : <Signed value={e.paper.net_pnl} text={`$${e.paper.net_pnl.replace("-", "")}`} />}</dd>
              {e.paper.closed_trades === 0 ? null : <dd className="text-[12px] text-text-2">{e.paper.closed_trades} trades</dd>}
            </div>
          </dl>
          {props.action === undefined ? null : <div className="sm:col-start-2 lg:col-auto lg:w-[170px]">{props.action(e)}</div>}
        </li>
      ))}
    </ol>
  );
}
