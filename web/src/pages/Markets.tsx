import { useDeferredValue, useState, type ReactNode } from "react";
import { Check, Plus, Search } from "lucide-react";
import { change, className, shortMint, size, tokenPrice } from "../domain/browse.js";
import { marketPath, newStrategy } from "../domain/venue.js";
import { useAsset } from "../hooks/actions.js";
import { useAssets, useMyAssets, usePools, useTapes } from "../hooks/queries.js";
import type { FoundAsset } from "../api/schemas.js";
import { PageHead, Problem, Segmented } from "../components/controls.js";
import { Link } from "../components/shell.js";
import { Failure, Loading } from "../components/ui.js";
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
  const query = useDeferredValue(typed.trim());
  const found = useAssets(view === "mine" || view === "pools" ? null : `${view} ${query}`);
  const mine = useMyAssets("all");
  const act = useAsset(() => {
    if (found.state === "ready") found.refresh();
    if (mine.state === "ready") mine.refresh();
  });
  const own: FoundAsset[] = mine.state === "ready" ? mine.data.assets.map((a) => ({ ...a, class: a.kind === "perp" ? "perp" : "token", mine: true, in_strategies: false, verified: true })) : [];
  const res = view === "mine" ? mine : found;
  const all = view === "mine" ? own.filter((a) => `${a.symbol} ${a.name}`.toLowerCase().includes(query.toLowerCase())) : found.state === "ready" ? found.data.assets : [];
  const classes = view === "perp" && found.state === "ready" ? (found.data.classes ?? []) : [];
  const shown = view === "perp" && kind !== null ? all.filter((a) => a.class === kind) : all;
  return (
    <div className="screen">
      <PageHead title="Markets">Prices, order books, pools and recordings, for anything you can trade.</PageHead>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<View> label="Show" value={view} options={VIEWS} change={setView} />
        <label className="relative min-w-0 flex-1 sm:max-w-md">
          <span className="sr-only">Search</span>
          <Search aria-hidden size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-2" />
          <input type="search" className="field !pl-10" placeholder={view === "token" ? "Name, symbol or address" : "Name or symbol"} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
      </div>
      {classes.length < 2 ? null : (
        <div role="group" aria-label="Kind" className="flex flex-wrap gap-2">
          {[null, ...classes].map((c) => (
            <button key={c ?? "all"} type="button" className="chip" aria-pressed={kind === c} onClick={() => setKind(c)}>
              {c === null ? "All" : className(c)}
            </button>
          ))}
        </div>
      )}
      {view === "pools" ? (
        <Pools query={query} />
      ) : (
        <>
      <Problem error={act.error} />
      {res.state === "loading" ? <Loading label="Loading assets" rows={8} /> : null}
      {res.state === "error" ? <Failure what="The assets" error={res.error} retry={res.retry} /> : null}
      {res.state === "ready" && shown.length === 0 ? <p className="panel text-text-2">{view === "mine" && query === "" ? "Nothing here yet. Add something from Perps or Solana tokens." : "Nothing by that name."}</p> : null}
      {res.state === "ready" && shown.length > 0 ? (
        <ul className="find-list">
          {shown.map((a) => (
            <Row key={`${a.kind} ${a.ref}`} a={a} busy={act.busy} set={(on) => void act.run(on, a.kind, a.ref)} />
          ))}
        </ul>
      ) : null}
        </>
      )}
    </div>
  );
}

function Row(props: { a: FoundAsset; busy: boolean; set: (on: boolean) => void }): ReactNode {
  const { a } = props;
  const moved = change(a.change_24h_pct ?? null);
  return (
    <li className="find-row">
      <TokenLogo symbol={a.symbol} logoUrl={a.logo} size={40} />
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
        {a.kind === "token" ? (
          <>
            {a.price_usd == null ? null : <span>{tokenPrice(a.price_usd)}</span>}
            {moved.good === null ? null : <span className={moved.good ? "text-gain" : "text-loss"}>{moved.text}</span>}
            {a.liquidity_usd == null ? null : <span className="text-text-2">{size(a.liquidity_usd)} liquidity</span>}
          </>
        ) : a.max_leverage === undefined ? null : (
          <>
            <span className="text-text-2">{className(a.class)}</span>
            <span className="text-text-2">up to {a.max_leverage}x</span>
          </>
        )}
      </span>
      <span className="flex items-center gap-2">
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
