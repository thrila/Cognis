import { useEffect, useState, type ReactNode } from "react";
import type { Exposure, HedgeOffer, HedgeView, NetView } from "../api/schemas.js";
import { useCloseHedge, useOpenHedge } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useExposure } from "../hooks/queries.js";
import { Facts, Problem, Segmented, SliderField } from "../components/controls.js";
import { money } from "../components/deployment.js";
import { Link } from "../components/shell.js";
import { Badge, Button, Failure, Signed, Stale } from "../components/ui.js";

// What every running strategy holds together, and one paper hedge against it (SPEC.md "Hedging"). Its
// cost and the loss at which it ends are shown before the button that opens it (MN-HG-1, MN-HG-4).

const way = (v: string): string => (Number(v) === 0 ? "Flat" : `${money(v)} ${Number(v) < 0 ? "short" : "long"}`);
/** What someone pays: a figure below zero is paid to them. */
const paid = (v: string): string => (Number(v) < 0 ? `${money(v)} paid to you` : money(v));

/** A value once it has stood still for a moment. */
function useSettled<T>(value: T, ms = 350): T {
  const [kept, setKept] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setKept(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return kept;
}

export function ExposurePanel(): ReactNode {
  const [market, setMarket] = useState("BTC");
  const [part, setPart] = useState(50);
  const res = useExposure(useSettled(`${market} ${String(100 - part)}`));
  const [seen, setSeen] = useState<Exposure | null>(null);
  const fresh = res.state === "ready" ? res.data : null;
  // The last answer stays up while the next is worked out, so the slider never empties the page.
  useEffect(() => {
    if (fresh !== null) setSeen(fresh);
  }, [fresh]);
  usePolling(res, seen !== null && (seen.paper.items.length > 0 || seen.hedge !== null), 20_000);
  if (res.state === "error") return <Failure what="What you hold" error={res.error} retry={res.retry} />;
  const v = fresh ?? seen;
  if (v === null || (v.paper.items.length === 0 && v.venue === null && v.hedge === null)) return null;
  const again = res.state === "ready" ? res.refresh : (): void => undefined;
  return (
    <section aria-labelledby="exp-h" className="panel grid gap-6">
      <h2 id="exp-h" className="section-h !mb-0">
        What you hold now
      </h2>
      <Stale error={res.state === "ready" ? res.stale : undefined} />
      {v.paper.items.length === 0 && v.hedge === null ? null : <Net title={v.venue === null ? null : "On paper"} net={v.paper} />}
      {v.venue === null ? null : <Net title="On venue accounts" net={v.venue} />}
      {v.hedge === null ? null : <OpenHedge h={v.hedge} refresh={again} />}
      {v.offer === null ? null : (
        <div className="grid gap-5 border-t border-border pt-6">
          <div className="grid items-end gap-x-10 gap-y-5 sm:grid-cols-2">
            <SliderField label="Hedge this much of it" value={part} min={10} max={100} step={10} show={(x) => `${String(x)}%`} change={setPart} />
            {v.choices.length < 2 ? null : <Segmented label="Hedge in" value={market} options={v.choices.map((c) => ({ value: c, label: c }))} change={setMarket} />}
          </div>
          {v.offer.ok ? <Offer offer={v.offer} waiting={fresh === null || fresh.offer?.ok !== true || fresh.offer.market !== market} refresh={again} /> : <p className="text-warn">{v.offer.why}</p>}
          <p className="max-w-2xl text-note text-text-2">{v.note}</p>
        </div>
      )}
    </section>
  );
}

function Net(props: { title: string | null; net: NetView }): ReactNode {
  const { net } = props;
  return (
    <div>
      {props.title === null ? null : <h3 className="mb-3 font-medium">{props.title}</h3>}
      <Facts
        items={[
          { label: "Net", value: way(net.net_usd) },
          { label: "Long", value: money(net.long_usd) },
          { label: "Short", value: money(net.short_usd) },
          { label: "Moves like", value: net.btc_usd === null ? "Not known" : `${way(net.btc_usd)} BTC`, hint: "Last 30 days" },
        ]}
      />
      <ul className="mt-4 divide-y divide-border border-y border-border">
        {net.items.map((i) => (
          <li key={i.deployment}>
            <Link to={`/app/desk/${i.deployment}`} className="flex items-baseline justify-between gap-4 py-2.5 hover:bg-text/4">
              <span className="min-w-0 truncate">{i.name}</span>
              <span className="shrink-0 num">
                {i.side === "short" ? "Short" : "Long"} {i.symbol} {money(i.value_usd)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Offer(props: { offer: HedgeOffer; waiting: boolean; refresh: () => void }): ReactNode {
  const { offer: o } = props;
  const open = useOpenHedge(props.refresh);
  return (
    <div className="grid gap-5">
      <Facts
        items={[
          { label: `${o.side === "short" ? "Short" : "Long"} ${o.market}`, value: money(o.value_usd), hint: `${o.size} at $${o.price}` },
          { label: "Net after", value: way(o.net_after_usd), ...(o.held_by === null ? {} : { hint: o.held_by === "leverage" ? "Kept smaller by your leverage limit" : "Kept smaller: more would turn you against BTC" }) },
          { label: "Fees, in and out", value: money(o.fees_usd), hint: `and about ${money(o.slippage_usd)} in price` },
          { label: "Funding a day", value: paid(o.funding_day_usd), hint: "At the rate now, which changes" },
        ]}
      />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button kind="primary" busy={open.busy} disabled={props.waiting} onClick={() => void open.run({ market: o.market, side: o.side, size: o.size, price: o.price, loss_limit_usd: o.loss_limit_usd })}>
          Open on paper
        </Button>
        <p className="max-w-xl text-text-2">It stays open until you close it. It closes by itself only if it loses {money(o.loss_limit_usd)}, or a run it covers reaches its loss limit.</p>
      </div>
      <Problem error={open.error} />
    </div>
  );
}

export function OpenHedge(props: { h: HedgeView; refresh: () => void }): ReactNode {
  const { h } = props;
  const close = useCloseHedge(props.refresh);
  return (
    <div className="grid gap-4 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-large font-semibold">
            {h.side === "short" ? "Short" : "Long"} {h.symbol} hedge
          </h3>
          <Badge>Simulated</Badge>
          {h.covered_closed ? <Badge tone="warn">What it covered has closed</Badge> : null}
        </div>
        <Button kind={h.covered_closed ? "primary" : "secondary"} busy={close.busy} onClick={() => void close.run(h.hedge)}>
          Close hedge
        </Button>
      </div>
      <Facts
        items={[
          { label: "Made so far", value: <Signed value={h.pnl_usd} text={money(h.pnl_usd)} />, hint: `Closing costs about ${money(h.close_cost_usd ?? "0")}` },
          { label: "Size", value: money(h.value_usd), hint: `${h.size} from $${h.entry}` },
          { label: "Funding", value: paid(h.funding_paid_usd) },
          { label: "Closes itself at", value: `-${money(h.loss_limit_usd)}` },
        ]}
      />
      <Problem error={close.error} />
    </div>
  );
}
