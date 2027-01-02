import { Check, Minus } from "lucide-react";
import type { ReactNode } from "react";
import type { SignalCheck, Waiting } from "../api/schemas.js";
import { nextClose, partText } from "../domain/waiting.js";
import { TokenLogo } from "./ui/TokenLogo.js";

// What a run is waiting for: each market's signals at its last closed bar, on or off, with the numbers behind them.

const WHEN = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Signal(props: { s: SignalCheck }): ReactNode {
  const { s } = props;
  const on = s.on === true;
  return (
    <li className="flex gap-2.5">
      {on ? <Check aria-hidden size={16} className="mt-1 shrink-0 text-gain" /> : <Minus aria-hidden size={16} className="mt-1 shrink-0 text-text-2" />}
      <span className="min-w-0">
        <span className={on ? "font-medium" : "text-text-2"}>
          {s.name}
          <span className="sr-only">{on ? ": on" : ": off"}</span>
        </span>
        {s.on === null ? <span className="block text-note text-text-2">Not reached on this bar</span> : null}
        {s.any && s.parts.length > 1 ? <span className="block text-note text-text-2">Any one of these</span> : null}
        {s.parts.map((p, i) => (
          <span key={String(i)} className={`block text-note num ${p.yes ? "text-text-2" : "text-text"}`}>
            {partText(p)}
          </span>
        ))}
      </span>
    </li>
  );
}

export function WaitingFor(props: { markets: readonly Waiting[]; barMs: number }): ReactNode {
  if (props.markets.length === 0) return null;
  const next = nextClose(props.markets, props.barMs);
  return (
    <section aria-labelledby="wait-h">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="wait-h" className="section-h !mb-0">
          Waiting for
        </h2>
        <span className="text-note text-text-2 num">Next bar closes {WHEN.format(next)}</span>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {props.markets.map((m) => (
          <li key={m.symbol} className="panel !p-4">
            <p className="mb-3 flex items-center gap-2.5">
              <TokenLogo symbol={m.symbol} size={24} />
              <span className="font-medium">{m.symbol}</span>
              <span className="ml-auto text-note text-text-2 num">
                {m.signals.filter((s) => s.on === true).length} of {m.signals.length} on
              </span>
            </p>
            <ul className="grid gap-2">
              {m.signals.map((s) => (
                <Signal key={s.name} s={s} />
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
