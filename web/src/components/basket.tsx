import type { ReactNode } from "react";
import type { Basket } from "../api/schemas.js";
import { pathOf, scaleFor } from "../domain/corridor.js";
import { Badge, Signed } from "./ui.js";

// A basket with a loss floor beside the same basket without one.

const pct = (bps: number): string => `${(Math.abs(bps) / 100).toFixed(2)}%`;
const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function BasketView(props: { basket: Basket }): ReactNode {
  const b = props.basket;
  const all = [0, b.floor_bps, ...b.curve.flatMap((c) => [c.value_bps, c.plain_bps])];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const pad = Math.max(10, (high - low) * 0.08);
  const s = scaleFor(b.from, b.to, low - pad, high + pad);
  const line = (pick: (c: Basket["curve"][number]) => number): string => pathOf(b.curve.map((c) => ({ x: s.x(c.at), y: s.y(pick(c)) })));
  const invested = `${pathOf(b.curve.map((c) => ({ x: s.x(c.at), y: 100 - c.invested_pct })), true)} L100 100 L0 100 Z`;
  return (
    <section aria-labelledby="bk-h">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 id="bk-h" className="display text-[24px] leading-7">
          {b.held_floor ? "The floor held" : "It fell through the floor"}
        </h2>
        <Badge>Simulated</Badge>
      </div>
      <figure className="m-0" aria-label={`With the floor: ${pct(b.return_bps)} ${b.return_bps < 0 ? "lost" : "made"}. Without it: ${pct(b.plain_return_bps)} ${b.plain_return_bps < 0 ? "lost" : "made"}.`}>
        <div className="relative h-[300px]">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
            <line x1="0" x2="100" y1={s.y(0)} y2={s.y(0)} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
            <line x1="0" x2="100" y1={s.y(b.floor_bps)} y2={s.y(b.floor_bps)} stroke="var(--loss)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            <path d={line((c) => c.plain_bps)} fill="none" stroke="var(--text-2)" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            <path d={line((c) => c.value_bps)} fill="none" stroke="var(--accent-line)" strokeWidth="2.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          <span className="absolute right-0 -translate-y-full pb-0.5 text-[12px] text-loss" style={{ top: `${String(s.y(b.floor_bps))}%` }}>
            Floor, {pct(b.floor_bps)} down
          </span>
        </div>
        <p className="mt-4 text-[12px] text-text-2">Share invested</p>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="h-12 w-full">
          <path d={invested} fill="var(--accent-line)" opacity="0.35" />
        </svg>
        <figcaption className="mt-2 flex flex-wrap justify-between gap-x-6 gap-y-1 text-[12px] text-text-2">
          <span>
            <b className="font-medium text-accent-text">Solid</b>: with the floor. <b className="font-medium">Dashed</b>: without it.
          </span>
          <span>
            {day(b.from)} to {day(b.to)}
          </span>
        </figcaption>
      </figure>
      <table className="mt-6 w-full max-w-xl text-right text-[14px]">
        <thead>
          <tr className="text-[12px] text-text-2">
            <th scope="col" className="text-left font-normal">
              <span className="sr-only">Measure</span>
            </th>
            <th scope="col" className="pb-1 font-normal">
              With the floor
            </th>
            <th scope="col" className="pb-1 font-normal">
              Without
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-border">
            <th scope="row" className="py-2 text-left font-normal text-text-2">
              Result
            </th>
            <td>
              <Signed value={String(b.return_bps)} text={pct(b.return_bps)} />
            </td>
            <td>
              <Signed value={String(b.plain_return_bps)} text={pct(b.plain_return_bps)} />
            </td>
          </tr>
          <tr className="border-t border-border">
            <th scope="row" className="py-2 text-left font-normal text-text-2">
              Deepest fall from a high
            </th>
            <td className="num">{pct(b.worst_fall_bps)}</td>
            <td className="num">{pct(b.plain_worst_fall_bps)}</td>
          </tr>
          {b.legs.map((l) => (
            <tr key={l.playbook} className="border-t border-border">
              <th scope="row" className="py-2 text-left font-normal">
                {l.name} <span className="text-text-2">{l.weight_pct}%</span>
              </th>
              <td className="text-text-2 num">{l.trades} trades</td>
              <td>
                <Signed value={String(l.return_bps)} text={pct(l.return_bps)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 max-w-xl text-[13px] text-text-2">{b.note}</p>
    </section>
  );
}
