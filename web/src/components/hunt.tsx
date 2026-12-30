import type { ReactNode } from "react";
import type { Hunt, HuntDetail, HuntPreview } from "../api/schemas.js";
import { pathOf } from "../domain/corridor.js";
import { age, exitWords, filterWords, shortUsd, trialWords } from "../domain/hunt.js";
import { share, timeLeft } from "../domain/steps.js";
import { shortAddress } from "../domain/format.js";
import { Facts, Meter } from "./controls.js";
import { Badge, Signed } from "./ui.js";

// Token hunts, drawn the same way on the page and in agent chat.

export const hunting = (h: Hunt): boolean => h.status !== "stopped";
export const Sol = (props: { value: string }): ReactNode => <Signed value={props.value} text={`${props.value.replace("-", "")} SOL`} />;

export function HuntBadges(props: { h: Hunt }): ReactNode {
  const { h } = props;
  return (
    <>
      <Badge tone={h.mode === "live" ? "warn" : "neutral"}>{h.mode === "live" ? "Live" : "Paper"}</Badge>
      <Badge tone={h.status === "active" ? "accent" : "neutral"} live={h.status === "active"}>{h.status === "active" ? "Running" : h.status === "stopping" ? "Stopping" : "Stopped"}</Badge>
    </>
  );
}

/** The three things a trial has to show before it can go live. */
export function Trial(props: { h: Hunt }): ReactNode {
  const { trial } = props.h;
  if (trial === null) return null;
  const live = hunting(props.h);
  return (
    <div>
      <p className="mb-3 font-medium">{trialWords(trial)}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Meter label="Trial time" value={share(trial.ran_ms, trial.needs_ms)} done={trial.ran_ms >= trial.needs_ms} live={live} left="12 hours on paper" right={timeLeft(trial.ran_ms, trial.needs_ms)} />
        <Meter label="Closed trades" value={share(trial.trades, trial.needs_trades)} done={trial.trades >= trial.needs_trades} left="Closed trades" right={`${String(trial.trades)} of ${String(trial.needs_trades)}`} />
      </div>
    </div>
  );
}

/** Tokens looked at, narrowed by each filter in turn to the ones that match. */
export function Funnel(props: { p: HuntPreview }): ReactNode {
  const { p } = props;
  let left = p.looked_at;
  return (
    <div>
      <p className="display text-sum leading-7">
        {p.matched === 0 ? "Nothing matches right now" : p.matched === 1 ? "1 token matches" : `${String(p.matched)} tokens match`}
        <span className="text-text-2"> of {p.looked_at}</span>
      </p>
      {p.signals.length === 0 ? null : (
        <ul className="funnel" aria-label="Tokens each signal is true for">
          {p.signals.map((s) => (
            <li key={s.name}>
              <span>{s.name}</span>
              <span className="funnel-bar" aria-hidden>
                <i style={{ width: `${String(share(s.tokens, p.looked_at))}%` }} />
              </span>
              <span className="num text-text-2">{s.tokens}</span>
            </li>
          ))}
        </ul>
      )}
      <ol className="funnel" hidden={p.signals.length > 0}>
        {p.turned_away.map((t) => {
          left -= t.tokens;
          return (
            <li key={t.filter}>
              <span>{filterWords(t.filter)}</span>
              <span className="funnel-bar" aria-hidden>
                <i style={{ width: `${String(share(left, p.looked_at))}%` }} />
                <b style={{ width: `${String(share(t.tokens, p.looked_at))}%` }} />
              </span>
              <span className="num text-text-2">-{t.tokens}</span>
            </li>
          );
        })}
      </ol>
      {p.tokens.length === 0 ? null : (
        <ul className="divide-y divide-border border-y border-border">
          {p.tokens.map((t) => (
            <li key={t.mint} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2.5">
              <span className="truncate font-medium">
                {t.symbol} <span className="font-normal text-text-2">{age(t.age_min)} old</span>
              </span>
              <Signed value={String(t.change_5m_pct)} text={`${Math.abs(t.change_5m_pct).toFixed(1)}%`} />
              <span className="text-note text-text-2 num">
                {shortUsd(t.mcap_usd)} cap · {shortUsd(t.liquidity_usd)} liquidity · {t.holders.toLocaleString("en-US")} holders
              </span>
              <a className="text-right text-note text-text-2 underline-offset-2 hover:underline" href={`https://pump.fun/coin/${encodeURIComponent(t.mint)}`} target="_blank" rel="noreferrer">
                {shortAddress(t.mint)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Equity over the run, with the line it stops at. */
function Equity(props: { h: HuntDetail }): ReactNode {
  const { h } = props;
  const stop = Number(h.loss_line_sol);
  const points = [...h.points.map((p) => ({ at: p.at, v: Number(p.equity_sol) })), ...(h.last_at === null ? [] : [{ at: h.last_at, v: Number(h.equity_sol) }])];
  const first = points[0];
  if (first === undefined || points.length < 2) return null;
  const high = Math.max(Number(h.start_sol), ...points.map((p) => p.v));
  const low = Math.min(stop, ...points.map((p) => p.v));
  const room = (high - low) * 0.12 || 1;
  const y = (v: number): number => ((high + room - v) / (high - low + room * 2)) * 100;
  const span = Math.max(1, (points.at(-1)?.at ?? 0) - first.at);
  return (
    <figure className="hunt-equity" aria-label={`Equity ${h.equity_sol} SOL. It stops at ${h.loss_line_sol} SOL.`}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <line x1="0" x2="100" y1={y(stop)} y2={y(stop)} stroke="var(--loss)" vectorEffect="non-scaling-stroke" />
        <line x1="0" x2="100" y1={y(Number(h.start_sol))} y2={y(Number(h.start_sol))} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
        <path d={pathOf(points.map((p) => ({ x: ((p.at - first.at) / span) * 100, y: y(p.v) })))} fill="none" stroke="var(--accent-line)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption style={{ top: `${String(y(stop))}%` }}>Stops at {h.loss_line_sol} SOL</figcaption>
    </figure>
  );
}

const clock = (at: number): string => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function HuntFacts(props: { h: HuntDetail }): ReactNode {
  const { h } = props;
  return (
    <div className="grid gap-7">
      <Facts
        items={[
          { label: "Equity", value: `${h.equity_sol} SOL`, hint: `from ${h.start_sol}` },
          { label: "Profit", value: <Sol value={h.pnl_sol} /> },
          { label: "Closed trades", value: String(h.closed), hint: `${String(h.wins)} won` },
          { label: "Open", value: `${String(h.held.length)} of ${String(h.hunt.guardrails.max_open)}` },
        ]}
      />
      <Equity h={h} />
      {h.held.length === 0 ? null : (
        <section aria-label="Open tokens">
          <h2 className="mb-1 font-semibold">Holding</h2>
          <ul className="divide-y divide-border border-y border-border">
            {h.held.map((t) => (
              <li key={t.mint} className="flex items-baseline justify-between gap-4 py-2.5">
                <span className="font-medium">
                  {t.symbol} <span className="font-normal text-text-2">{t.because.join(", ")}</span>
                </span>
                <span className="text-text-2 num">{t.cost_sol} SOL in</span>
                {t.priced && t.change_pct !== null ? <Signed value={String(t.change_pct)} text={`${Math.abs(t.change_pct).toFixed(1)}%`} /> : <span className="text-warn">No price</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {h.trades.length === 0 ? null : (
        <section aria-label="Closed trades">
          <h2 className="mb-1 font-semibold">Closed</h2>
          <ul className="divide-y divide-border border-y border-border">
            {h.trades.slice(0, 30).map((t) => (
              <li key={`${t.mint}${String(t.closed_at)}`} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-4 py-2.5">
                <span>
                  <span className="font-medium">{t.symbol}</span> <span className="text-text-2">{exitWords(t.exit)}</span>
                </span>
                <time dateTime={new Date(t.closed_at).toISOString()} className="text-note text-text-2 num">
                  {clock(t.closed_at)}
                </time>
                <Sol value={t.pnl_sol} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
