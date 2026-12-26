import { useId, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { grouped } from "../domain/asset.js";
import { useMarkets } from "../hooks/queries.js";
import { cx } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";

// The markets a strategy may trade: chips with logos, and a list to add from.

export function UniversePicker(props: { value: readonly string[]; most: number; change: (v: readonly string[]) => void }): ReactNode {
  const { value, most } = props;
  const id = useId();
  const markets = useMarkets("all");
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const wanted = find.trim().toUpperCase();
  const all = markets.state === "ready" ? markets.data.filter((m) => m.symbol.toUpperCase().includes(wanted)) : [];
  const full = value.length >= most;
  const flip = (s: string): void => {
    if (value.includes(s)) {
      if (value.length > 1) props.change(value.filter((x) => x !== s));
    } else if (!full) props.change([...value, s]);
  };
  return (
    <div>
      <ul className="flex flex-wrap gap-2" aria-label="Markets it trades">
        {value.map((s) => (
          <li key={s} className="asset">
            <TokenLogo symbol={s} size={22} />
            <span className="font-medium">{s}</span>
            {value.length === 1 ? null : (
              <button type="button" aria-label={`Remove ${s}`} onClick={() => flip(s)}>
                <X aria-hidden size={14} />
              </button>
            )}
          </li>
        ))}
        <li>
          <button type="button" className="asset asset-add" aria-expanded={open} aria-controls={`${id}-all`} onClick={() => setOpen(!open)}>
            <Plus aria-hidden size={16} className={cx("transition-transform duration-(--dur-fast)", open && "rotate-45")} />
            {open ? "Done" : "Add"}
          </button>
        </li>
      </ul>
      <div id={`${id}-all`} className="unfold" data-open={open ? "" : undefined} inert={!open}>
        <div>
          <div className="pt-3">
            <input className="field" type="search" aria-label="Find a market" placeholder="Find a market" value={find} onChange={(e) => setFind(e.target.value)} />
            <div className="asset-list">
              {markets.state === "loading" ? <p className="text-text-2">Loading markets</p> : null}
              {markets.state === "error" ? <p className="text-loss">{markets.error.message}</p> : null}
              {markets.state === "ready" && all.length === 0 ? <p className="text-text-2">No market like that on Garuda.</p> : null}
              {grouped(all).map((g) => (
                <div key={g.name}>
                  <p className="mb-1.5 text-small text-text-2">{g.name}</p>
                  <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                    {g.markets.map((m) => (
                        <button key={m.symbol} type="button" className="asset-row" aria-pressed={value.includes(m.symbol)} disabled={full && !value.includes(m.symbol)} onClick={() => flip(m.symbol)}>
                          <TokenLogo symbol={m.symbol} size={24} />
                          <span className="min-w-0">
                            <span className="block truncate">{m.symbol}</span>
                            {/* Shut at weekends or overnight: it can still be tested, and trades when it opens. */}
                            {m.tradable ? null : <span className="block text-micro leading-3 text-text-2">Closed now</span>}
                          </span>
                        </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {full ? <p className="mt-2 text-note text-text-2">Six at most. Remove one to add another.</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
