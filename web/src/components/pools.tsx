import { useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import type { Pool, Tape } from "../api/schemas.js";
import { ago, formatPrice, formatUsdText, shortAddress, tickClock } from "../domain/format.js";
import { dexLabel, isSynthetic, pairLabel } from "../domain/tapes.js";
import { Badge } from "./ui.js";
import { PairLogo, usePoolLogos } from "./ui/TokenLogo.js";

// Recorded pools as rows that open onto their own chart, and the tapes they are on.

export function PoolRows(props: { pools: readonly Pool[]; tapes: readonly Tape[]; chart: (p: Pool) => ReactNode }): ReactNode {
  const logos = usePoolLogos(props.pools.map((p) => p.pool));
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="find-list">
      {props.pools.map((p) => (
        <li key={p.pool} className="border-b border-border">
          <button type="button" className="find-row pool-row" aria-expanded={open === p.pool} onClick={() => setOpen(open === p.pool ? null : p.pool)}>
            <PairLogo poolAddress={p.pool} baseSymbol={p.base_symbol} quoteSymbol={p.quote_symbol} logos={logos[p.pool]} size={32} />
            <span className="min-w-0">
              <span className="flex items-center gap-2 font-semibold">
                <span className="truncate">{pairLabel(p) ?? shortAddress(p.pool)}</span>
                {p.stale_ticks > 0 && props.tapes.some((t) => t.id === p.tape && t.status === "recording") ? <Badge tone="warn">quiet {tickClock(p.stale_ticks)}</Badge> : null}
              </span>
              <span className="block truncate text-note text-text-2">
                {p.dex === null ? "Solana" : dexLabel(p.dex)} · {(p.fee_bps / 100).toFixed(2)}% fee
              </span>
            </span>
            <span className="find-facts num">
              <span>{formatPrice(p.price_usd)}</span>
              <span className="text-text-2">{formatUsdText(p.liquidity_usd, 0)} liquidity</span>
              <span className="text-text-2">{formatUsdText(p.volume_24h_usd, 0)} a day</span>
            </span>
            <span className="text-note text-text-2">{open === p.pool ? "Close" : "Chart"}</span>
          </button>
          {open === p.pool ? (
            <div className="px-1 pb-6">
              {props.chart(p)}
              <a href={`https://solscan.io/account/${p.pool}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-note text-accent-text hover:underline">
                Solscan
                <ExternalLink aria-hidden size={12} />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function TapeRows(props: { tapes: readonly Tape[]; now: number }): ReactNode {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {props.tapes.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
          <span className="font-medium">{t.name}</span>
          <Badge tone={t.status === "done" ? "neutral" : "gain"} live={t.status !== "done"}>{t.status === "done" ? "Finished" : "Recording"}</Badge>
          <span className="text-note text-text-2 num">
            {t.pools.length} pools · {t.last_tick === null ? "nothing yet" : `${tickClock(t.last_tick + 1)} long`} · {isSynthetic(t.started_at) ? "made up for testing" : ago(t.started_at, props.now)}
          </span>
        </li>
      ))}
    </ul>
  );
}
