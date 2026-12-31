import { useDeferredValue, useState, type ReactNode } from "react";
import { Check, Plus, Search } from "lucide-react";
import { fundingText, readings, sorted, SORTS, type Reading, type Sort } from "../domain/movers.js";
import { useLive, useLiveStats } from "../hooks/live.js";
import type { LiveStat } from "../platform/live.js";
import { change, className, shortMint, size, tokenPrice } from "../domain/browse.js";
import { marketPath, newStrategy } from "../domain/venue.js";
import { useAsset } from "../hooks/actions.js";
import { useAssets, useMyAssets, usePools, useTapes } from "../hooks/queries.js";
import type { FoundAsset } from "../api/schemas.js";
import { PageHead, Problem, Segmented } from "../components/controls.js";
import { Link } from "../components/shell.js";
import { Badge, Failure, Loading } from "../components/ui.js";
import { PoolRows, TapeRows } from "../components/pools.js";
import { pairLabel } from "../domain/tapes.js";
import { PoolChart } from "./PoolChart.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";

// Everything that can be traded or watched. Each opens onto its own page: prices, order book,
// pools and recordings together.

type View = "perp" | "token" | "mine" | "pools";
const VIEWS = [
  { value: "perp", label: "Perps" },
  { value: "token", label: "Solana tokens" },
  { value: "pools", label: "Pools" },
  { value: "mine", label: "My assets" },
] as const;

export function MarketsPage(props: { search: string }): ReactNode {
  const [view, setView] = useState<View>(() => VIEWS.find((v) => v.value === new URLSearchParams(props.search).get("show"))?.value ?? "perp");
  const [typed, setTyped] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [by, setBy] = useState<Sort>("volume");
  const stats = useLiveStats(view === "perp" || view === "mine");
  const live = useLive();
  const query = useDeferredValue(typed.trim());
  const found = useAssets(view === "mine" || view === "pools" ? null : `${view} ${query}`);
  const mine = useMyAssets("all");
  const act = useAsset(() => {
    if (found.state === "ready") found.refresh();
    if (mine.state === "ready") mine.refresh();
  });
  const own: FoundAsset[] = mine.state === "ready" ? mine.data.assets.map((a) => ({ ...a, class: a.kind === "perp" ? "perp" : "token", mine: true, in_strategies: false, verified: true })) : [];
  const res = view === "mine" ? mine : found;
  // The stream names every market before the list is here: it is shown at once, and filled in after.
  const early: FoundAsset[] = view === "perp" && found.state === "loading" ? [...stats.keys()].filter((s) => s.toLowerCase().includes(query.toLowerCase())).map((s) => ({ kind: "perp", ref: s, symbol: s, name: "", logo: null, class: "perp", mine: false, in_strategies: false, verified: true })) : [];
  const all = view === "mine" ? own.filter((a) => `${a.symbol} ${a.name}`.toLowerCase().includes(query.toLowerCase())) : found.state === "ready" ? found.data.assets : early;
  const classes = view === "perp" && found.state === "ready" ? (found.data.classes ?? []) : [];
  const some = view === "perp" && kind !== null ? all.filter((a) => a.class === kind) : all;
  const shown = view === "perp" && stats.size > 0 ? sorted(some, stats, by) : some;
  const first = view === "perp" && query === "" ? readings(stats) : [];
  return (
    <div className="screen">
      <PageHead title="Markets">Prices, order books, pools and recordings, for anything you can trade.</PageHead>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<View> label="Show" value={view} options={VIEWS} change={setView} />
        <label className="relative w-full min-w-0 sm:w-auto sm:max-w-md sm:flex-1">
          <span className="sr-only">Search</span>
          <Search aria-hidden size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-2" />
          <input type="search" className="field !pl-10" placeholder={view === "token" ? "Name, symbol or address" : "Name or symbol"} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
      </div>
      {first.length === 0 ? null : <Standouts all={first} />}
      {classes.length < 2 ? null : (
        <div role="group" aria-label="Kind" className="flex flex-wrap gap-2">
          {[null, ...classes].map((c) => (
            <button key={c ?? "all"} type="button" className="chip" aria-pressed={kind === c} onClick={() => setKind(c)}>
              {c === null ? "All" : className(c)}
            </button>
          ))}
        </div>
      )}
      {view === "perp" && stats.size > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<Sort> label="Order by" value={by} options={SORTS} change={setBy} />
          {live ? (
            <Badge tone="accent" live>
              Live
            </Badge>
          ) : null}
        </div>
      ) : null}
      {view === "pools" ? (
        <Pools query={query} />
      ) : (
        <>
      <Problem error={act.error} />
      {res.state === "loading" && shown.length === 0 ? <Loading label="Loading assets" rows={8} /> : null}
      {res.state === "error" ? <Failure what="The assets" error={res.error} retry={res.retry} /> : null}
      {res.state === "ready" && shown.length === 0 ? <p className="panel text-text-2">{view === "mine" && query === "" ? "Nothing here yet. Add something from Perps or Solana tokens." : "Nothing by that name."}</p> : null}
      {shown.length > 0 ? (
        <ul className="find-list">
          {shown.map((a) => (
            <Row key={`${a.kind} ${a.ref}`} a={a} stat={a.kind === "perp" ? stats.get(a.symbol) : undefined} busy={act.busy || res.state !== "ready"} set={(on) => void act.run(on, a.kind, a.ref)} />
          ))}
        </ul>
      ) : null}
        </>
      )}
    </div>
  );
}

/** What to look at first. Each opens its market. */
function Standouts(props: { all: readonly Reading[] }): ReactNode {
  return (
    <ul className="standouts" aria-label="Standing out now">
      {props.all.map((r) => (
        <li key={r.what}>
          <Link to={marketPath({ kind: "perp", ref: r.symbol })} className="panel standout">
            <span className="text-note text-text-2">{r.what}</span>
            <span className="flex items-center gap-3">
              <span className="inline-flex" data-carry={marketPath({ kind: "perp", ref: r.symbol })}>
                <TokenLogo symbol={r.symbol} logoUrl={null} size={32} />
              </span>
              <b className="text-lead font-semibold">{r.symbol}</b>
              <span className={`num ml-auto text-lead ${r.good === null ? "" : r.good ? "text-gain" : "text-loss"}`}>{r.value}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Row(props: { a: FoundAsset; stat: LiveStat | undefined; busy: boolean; set: (on: boolean) => void }): ReactNode {
  const { a, stat } = props;
  const moved = change(stat === undefined ? (a.change_24h_pct ?? null) : stat.change);
  const price = stat?.price ?? a.price_usd;
  return (
    <li className="find-row">
      <span className="inline-flex" data-carry={marketPath(a)}>
        <TokenLogo symbol={a.symbol} logoUrl={a.logo} size={40} />
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-2 font-semibold">
          <Link to={marketPath(a)} className="truncate hover:underline">
            {a.symbol}
          </Link>
          {a.kind === "token" && !a.verified ? <span className="text-small font-normal text-warn">Not verified</span> : null}
        </span>
        <span className="block truncate text-note text-text-2">
          {a.name}
          {a.kind === "token" ? <span className="num"> · {shortMint(a.ref)}</span> : null}
        </span>
      </span>
      <span className="find-facts num">
        {price == null ? null : <span>{tokenPrice(price)}</span>}
        {moved.good === null ? null : <span className={moved.good ? "text-gain" : "text-loss"}>{moved.text}</span>}
        {a.liquidity_usd == null ? null : <span className="text-text-2">{size(a.liquidity_usd)} liquidity</span>}
        {stat === undefined ? null : (
          <>
            <span className="text-text-2">{size(stat.volumeUsd)} traded</span>
            <span className="text-text-2">{size(stat.openUsd)} open</span>
            <span className="text-text-2">{fundingText(stat.funding)} funding</span>
          </>
        )}
        {a.max_leverage === undefined || stat !== undefined ? null : (
          <>
            <span className="text-text-2">{className(a.class)}</span>
            <span className="text-text-2">up to {a.max_leverage}x</span>
          </>
        )}
      </span>
      <span className="find-acts">
        {a.in_strategies ? (
          <Link to={`${newStrategy("phoenix")}&market=${encodeURIComponent(a.symbol)}`} className="chip chip-link">
            Trade it
          </Link>
        ) : null}
        <button type="button" className="chip" aria-pressed={a.mine} disabled={props.busy} aria-label={a.mine ? `Remove ${a.symbol} from my assets` : `Add ${a.symbol} to my assets`} onClick={() => props.set(!a.mine)}>
          {a.mine ? <Check aria-hidden size={16} /> : <Plus aria-hidden size={16} />}
          {a.mine ? "Added" : "Add"}
        </button>
      </span>
    </li>
  );
}

/** Solana pools Cognis recorded second by second, and the tapes they are on. */
function Pools(props: { query: string }): ReactNode {
  const pools = usePools("all");
  const tapes = useTapes("all");
  const all = tapes.state === "ready" ? tapes.data : [];
  const want = props.query.toLowerCase();
  if (pools.state === "loading") return <Loading label="Loading pools" rows={8} />;
  if (pools.state === "error") return <Failure what="The pools" error={pools.error} retry={pools.retry} />;
  const shown = pools.data.filter((p) => `${pairLabel(p) ?? ""} ${p.pool}`.toLowerCase().includes(want));
  return (
    <>
      {shown.length === 0 ? <p className="panel text-text-2">{pools.data.length === 0 ? "No pools recorded yet." : "Nothing by that name."}</p> : <PoolRows pools={shown} tapes={all} chart={(p) => <PoolChart pool={p} tapes={all} />} />}
      {all.length === 0 ? null : (
        <section aria-labelledby="tape-h">
          <h2 id="tape-h" className="section-h">
            Recordings
          </h2>
          <TapeRows tapes={all} now={Date.now()} />
        </section>
      )}
    </>
  );
}
