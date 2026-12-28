import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { usePromos } from "../hooks/queries.js";

/**
 * Active promo callouts (SPEC.md "Promo callouts"). Nothing renders while loading, on error, or
 * when the server has no callout switched on: a failed fetch never blocks or disturbs a page.
 */
export function PromoCallouts(): ReactNode {
  const res = usePromos("all");
  if (res.state !== "ready") return null;
  const live = res.data.filter((p) => p.active);
  if (live.length === 0) return null;
  return (
    <div className="promo-list">
      {live.map((p) => (
        <aside key={p.id} className="promo" aria-label={p.title}>
          <div className="promo-copy">
            <p className="promo-kicker">Offer</p>
            <h3 className="promo-title">{p.title}</h3>
            <p className="promo-body">{p.body}</p>
            {p.disclosure === null ? null : <p className="promo-disclosure">{p.disclosure}</p>}
          </div>
          <a className="promo-cta" href={p.url} target="_blank" rel="noopener noreferrer">
            {p.cta}
            <ArrowUpRight aria-hidden size={16} />
          </a>
        </aside>
      ))}
    </div>
  );
}
