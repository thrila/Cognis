import { useState, type ReactNode } from "react";
import type { LogStep, SignalTally } from "../api/schemas.js";
import { endOf, groupsOf, KIND, numbersOf, writerOf, type Group } from "../domain/log.js";
import { Segmented } from "./controls.js";
import { Badge, Button } from "./ui.js";
import { TokenLogo } from "./ui/TokenLogo.js";

// A strategy's log: each trade as one line of steps, from its signal to its close, and how each
// signal has done.

const WHEN = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** "+$12.40" or "−0.05 SOL". */
const won = (v: number, unit: string): string => `${v >= 0 ? "+" : "−"}${unit === "USD" ? dollars.format(Math.abs(v)) : `${num.format(Math.abs(v))} ${unit}`}`;
type View = "trades" | "all";
const VIEWS = [
  { value: "trades", label: "Decisions" },
  { value: "all", label: "Everything" },
] as const;
const FEW = 8;

export function StrategyLogView(props: { steps: readonly LogStep[]; signals: readonly SignalTally[]; unit: string; empty: string }): ReactNode {
  const [view, setView] = useState<View>("trades");
  const [most, setMost] = useState(FEW);
  const groups = groupsOf(props.steps);
  const main = groups.filter((g) => g.steps.some((s) => s.kind !== "signal" && s.kind !== "note") || g.steps.some((s) => writerOf(s) !== null));
  const shown = view === "trades" ? main : groups;
  return (
    <section aria-labelledby="log-h" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="log-h" className="section-h !mb-0">
          Log
        </h2>
        {groups.length === main.length ? null : <Segmented<View> label="Show" value={view} options={VIEWS} change={setView} />}
      </div>
      {props.signals.length === 0 ? null : (
        <ul className="signal-tally" aria-label="How each signal has done">
          {props.signals.map((s) => (
            <li key={s.name}>
              <span className="font-medium">{s.name}</span>
              <span className="text-text-2 num">
                seen {s.seen} · {s.trades === 0 ? "no trades" : `${String(s.wins)} of ${String(s.trades)} won`}
              </span>
              {s.trades === 0 ? null : (
                <span className={`num ${s.pnl >= 0 ? "text-gain" : "text-loss"}`}>
                  {won(s.pnl, props.unit)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown.length === 0 ? <p className="text-text-2">{props.empty}</p> : null}
      <ol className="log">
        {shown.slice(0, most).map((g, i) => (
          <Thread key={g.key} g={g} unit={props.unit} open={i === 0} />
        ))}
      </ol>
      {shown.length > most ? (
        <div>
          <Button kind="ghost" onClick={() => setMost((n) => n + 20)}>
            Show more
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Thread(props: { g: Group; unit: string; open: boolean }): ReactNode {
  const { g } = props;
  const [first, last] = [g.steps[0], g.steps.at(-1)];
  if (first === undefined || last === undefined) return null;
  const symbol = g.steps.find((s) => s.symbol !== null)?.symbol ?? null;
  const end = endOf(g);
  const signals = [...new Set(g.steps.flatMap((s) => s.signals))];
  const pnl = g.steps.findLast((s) => s.kind === "fill")?.values["pnl"];
  return (
    <li>
      <details open={props.open}>
        <summary>
          {symbol === null ? null : <TokenLogo symbol={symbol} size={24} />}
          <span className="min-w-0 flex-1">
            <span className="font-medium">{symbol ?? KIND[last.kind]}</span> <span className="text-text-2">{signals.length > 0 ? signals.join(", ") : last.name}</span>
          </span>
          {pnl === undefined ? <Badge tone="neutral">{end.text}</Badge> : <span className={`num ${pnl >= 0 ? "text-gain" : "text-loss"}`}>{won(pnl, props.unit)}</span>}
          <time dateTime={new Date(last.at).toISOString()} className="text-note text-text-2 num">
            {WHEN.format(last.at)}
          </time>
        </summary>
        <ol className="log-steps">
          {g.steps.map((s, i) => {
            const by = writerOf(s);
            const numbers = numbersOf(s);
            return (
              <li key={`${String(s.id ?? i)}`} data-kind={s.kind} data-by={by === null ? undefined : "agent"}>
                <span className="log-kind">{KIND[s.kind]}</span>
                <span className="min-w-0">
                  <span className="font-medium">{s.name}</span>
                  {by === null ? null : <span className="ml-2 text-small text-text-2">by {by}</span>}
                  {s.text === "" || s.text === s.name ? null : <span className="block text-text-2">{s.text}</span>}
                  {numbers.length === 0 ? null : <span className="block text-note text-text-2 num">{numbers.map(([k, v]) => `${k.replaceAll("_", " ")} ${num.format(v)}`).join(" · ")}</span>}
                </span>
                <time dateTime={new Date(s.at).toISOString()} className="text-note text-text-2 num">
                  {WHEN.format(s.at)}
                </time>
              </li>
            );
          })}
        </ol>
      </details>
    </li>
  );
}
