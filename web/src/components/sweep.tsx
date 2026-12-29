import { useMemo, type ReactNode } from "react";
import type { Sweep } from "../api/schemas.js";
import { pathOf } from "../domain/corridor.js";
import { atPlace } from "../domain/strategy-file.js";
import { join, type Test } from "../domain/sweep.js";
import { money, pct } from "./backtest.js";
import { Badge, cx, Signed } from "./ui.js";
import { TokenLogo } from "./ui/TokenLogo.js";

// Many backtests side by side: where each lands against luck, then each one's equity.

const nameOf = (t: Test): string => `${t.symbol} ${t.timeframe}, ${atPlace(t.axes, t)}`;

/** Every test's evidence on one line, with the point luck alone would reach. */
export function LuckLine(props: { tests: readonly { readonly t: number | null }[]; bar: number }): ReactNode {
  const ranked = props.tests.flatMap((t) => (t.t === null ? [] : [t.t]));
  const low = Math.min(-1, ...ranked) - 0.3;
  const high = Math.max(props.bar + 0.6, ...ranked) + 0.3;
  const x = (v: number): string => `${String(((v - low) / (high - low)) * 100)}%`;
  return (
    <div className="luck" role="img" aria-label={`${String(ranked.length)} tests ranked. Luck alone reaches ${props.bar.toFixed(1)}; the best here is ${ranked.length === 0 ? "unranked" : Math.max(...ranked).toFixed(1)}.`}>
      <span className="luck-zero" style={{ left: x(0) }}>
        No edge
      </span>
      <span className="luck-bar" data-end={Number.parseFloat(x(props.bar)) > 60 ? "" : undefined} style={{ left: x(props.bar) }}>
        Luck reaches here
      </span>
      {ranked.map((t, i) => (
        <i key={i} data-over={t > props.bar ? "" : undefined} style={{ left: x(t) }} />
      ))}
    </div>
  );
}

export function Mini(props: { t: Pick<Test, "curve" | "net_pnl">; most: number }): ReactNode {
  const { curve } = props.t;
  const path = useMemo(() => pathOf(curve.map((v, i) => ({ x: (i / Math.max(1, curve.length - 1)) * 100, y: 50 - (v / props.most) * 44 }))), [curve, props.most]);
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="mini">
      <line x1="0" x2="100" y1="50" y2="50" vectorEffect="non-scaling-stroke" />
      <path d={path} data-lost={props.t.net_pnl.startsWith("-") ? "" : undefined} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const PENDING = 9;
/** `waiting`: cells still being tested. `use`: pass a test's values to the file. */
export function SweepView(props: { parts: readonly Sweep[]; waiting?: boolean; use?: (t: Test) => void }): ReactNode {
  const { tests, bar, best, beats } = useMemo(() => join(props.parts), [props.parts]);
  const most = Math.max(50, ...tests.flatMap((t) => t.curve.map(Math.abs)));
  const skipped = props.parts.flatMap((p) => p.skipped);
  const Cell = props.use === undefined ? "div" : "button";
  return (
    <section aria-label="Backtests compared">
      {tests.length === 0 ? null : (
        <>
          <p className="display text-sum leading-7">{beats === 0 ? `None of ${String(tests.length)} beats luck.` : `${String(beats)} of ${String(tests.length)} beat luck.`}</p>
          <p className="mt-1 max-w-xl text-text-2">{beats === 0 ? "Try enough versions and one always looks good. These are no better than that." : `Best: ${best === null ? "" : nameOf(best)}. Validate it before you trust it.`}</p>
          <LuckLine tests={tests} bar={bar} />
        </>
      )}
      <ul className="sweep">
        {tests.map((t) => (
          <li key={nameOf(t)}>
            <Cell {...(props.use === undefined ? {} : { type: "button" as const, onClick: () => props.use?.(t), "aria-label": `Use ${nameOf(t)}` })} className={cx("sweep-cell", t === best && beats > 0 && "is-best")}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  <TokenLogo symbol={t.symbol} size={20} />
                  {t.symbol} {t.timeframe}
                </span>
                {t.own ? <Badge>Yours</Badge> : null}
              </span>
              <Mini t={t} most={most} />
              <span className="flex items-baseline justify-between gap-2">
                <Signed value={t.net_pnl} text={money(t.net_pnl.replace("-", ""))} />
                <span className="text-text-2 num">{t.trades} trades</span>
              </span>
              <span className="text-small text-text-2">
                {atPlace(t.axes, t)} · at worst −{pct(t.worst_drawdown_bps)}
              </span>
            </Cell>
          </li>
        ))}
        {props.waiting === true
          ? Array.from({ length: PENDING }, (_, i) => (
              <li key={`w${String(i)}`} aria-hidden>
                <div className="sweep-cell is-waiting" style={{ animationDelay: `${String(i * 70)}ms` }}>
                  <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="mini" style={{ animationDelay: `${String(i * 130)}ms` }}>
                    <path d="M0 28L12 22L22 27L34 14L46 20L58 10L70 18L84 8L100 13" vectorEffect="non-scaling-stroke" />
                  </svg>
                </div>
              </li>
            ))
          : null}
      </ul>
      {skipped.length === 0 ? null : <p className="mt-3 text-note text-text-2">Left out: {skipped.map((s) => `${s.symbol} ${s.timeframe} (${s.why})`).join("; ")}.</p>}
    </section>
  );
}
