import { useCallback, useState, type ReactNode } from "react";
import { Bell, Check, CircleDashed, Download, Plus, X, Zap } from "lucide-react";
import { Facts, PageHead, Problem, Segmented } from "../components/controls.js";
import { PoolRows } from "../components/pools.js";
import { Link } from "../components/shell.js";
import { Button, Failure, Loading, Skeleton } from "../components/ui.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";
import { change, shortMint, size, tokenPrice } from "../domain/browse.js";
import { shortUsd } from "../domain/hunt.js";
import { poolsOf } from "../domain/pools.js";
import { barMs } from "../domain/prices.js";
import { TIMEFRAMES } from "../domain/strategy-file.js";
import { isToken, newStrategy } from "../domain/venue.js";
import { useAsset, useDownload } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useAssets, useMarkets, useOrderBook, usePlaybooks, usePools, useStored, useTapes } from "../hooks/queries.js";
import type { FoundAsset, OrderBook } from "../api/schemas.js";
import { toggled } from "../domain/day-levels.js";
import { SetupPanel } from "./SetupPanel.js";
import { PoolChart } from "./PoolChart.js";
import { PricePanel } from "./PricePanel.js";

// One asset, everything known about it: prices, order book, the pools that hold it with their
// recordings, the bars stored for it, and the strategies trading it.

const SHOWN = 300;
const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function MarketPage(props: { asset: string }): ReactNode {
  const token = isToken(props.asset);
  const found = useAssets(`${token ? "token" : "perp"} ${props.asset}`);
  const markets = useMarkets("all");
  const act = useAsset(() => (found.state === "ready" ? found.refresh() : undefined));
  // A perp's chart needs its symbol alone: the name and logo come when they come.
  if (token && found.state === "loading") return <Loading label="Loading the market" rows={6} />;
  if (token && found.state === "error") return <Failure what="This market" error={found.error} retry={found.retry} />;
  const a = found.state === "ready" ? found.data.assets.find((x) => x.ref === props.asset) : undefined;
  const symbol = a?.symbol ?? (token ? "" : props.asset);
  const listed = markets.state === "ready" ? markets.data.some((m) => m.symbol === symbol) : markets.state === "loading" && /^[A-Z0-9]{1,16}$/.test(symbol);
  const traded = listed && !token;
  if (a === undefined && !traded && markets.state !== "loading" && found.state === "ready")
    return (
      <div className="screen">
        <PageHead title="Not found">
          Nothing is listed as {token ? shortMint(props.asset) : props.asset}.{" "}
          <Link to="/app/markets" className="text-accent-text hover:underline">
            All markets
          </Link>
        </PageHead>
      </div>
    );
  return (
    <div className="screen">
      <header className="page-head">
        <div className="flex min-w-0 items-center gap-4">
          <span className="inline-flex" data-carried>
            <TokenLogo symbol={symbol} logoUrl={a?.logo} size={52} />
          </span>
          <div className="min-w-0">
            <h1 className="display">{symbol}</h1>
            <p className="page-sub truncate">
              {a?.name ?? symbol}
              {token ? <span className="num"> · {shortMint(props.asset)}</span> : null}
              {token && a?.verified === false ? <span className="text-warn"> · Not verified</span> : null}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {a === undefined ? null : (
            <Button kind="ghost" icon={a.mine ? Check : Plus} busy={act.busy} onClick={() => void act.run(!a.mine, a.kind, a.ref)}>
              {a.mine ? "In my assets" : "Add to my assets"}
            </Button>
          )}
          {traded ? (
            <Button kind="ghost" icon={Bell} href={`/app/alerts?market=${encodeURIComponent(symbol)}`}>
              Alert me
            </Button>
          ) : null}
          {traded ? (
            <Button kind="primary" icon={Plus} href={`${newStrategy("garuda")}&market=${encodeURIComponent(symbol)}`}>
              New strategy
            </Button>
          ) : null}
        </div>
      </header>
      <Problem error={act.error} />
      {token ? a === undefined ? null : <TokenFacts a={a} /> : <Prices symbol={symbol} />}
      {token ? null : <Book symbol={symbol} />}
      <InPools symbol={symbol} token={token} />
      {token ? null : <Trading symbol={symbol} />}
      {token ? null : <StoredBars symbol={symbol} />}
    </div>
  );
}

function TokenFacts(props: { a: FoundAsset }): ReactNode {
  const { a } = props;
  const moved = change(a.change_24h_pct ?? null);
  return (
    <Facts
      items={[
        ...(a.price_usd == null ? [] : [{ label: "Price", value: tokenPrice(a.price_usd) }]),
        ...(moved.good === null ? [] : [{ label: "Today", value: <span className={moved.good ? "text-gain" : "text-loss"}>{moved.text}</span> }]),
        ...(a.liquidity_usd == null ? [] : [{ label: "Liquidity", value: size(a.liquidity_usd) }]),
      ]}
    />
  );
}

function Prices(props: { symbol: string }): ReactNode {
  const [timeframe, setTimeframe] = useState("1h");
  const [opened] = useState(() => Date.now());
  const [circling, setCircling] = useState(false);
  const [marks, setMarks] = useState<readonly number[]>([]);
  const pick = useCallback((time: number) => setMarks((m) => toggled(m, time)), []);
  // A day has too few 4h bars to say anything about its hours.
  const hasDays = timeframe !== "4h";
  const marking = circling && hasDays;
  return (
    <section aria-label="Prices" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Bars" value={timeframe} options={TIMEFRAMES.map((t) => ({ value: t.value, label: t.value }))} change={(t) => (setTimeframe(t), setMarks([]))} />
        {hasDays ? (
          <Button kind={circling ? "secondary" : "primary"} icon={circling ? X : CircleDashed} onClick={() => (setCircling(!circling), setMarks([]))}>
            {circling ? "Stop circling" : "Circle a setup"}
          </Button>
        ) : null}
      </div>
      {marking ? <p role="status">{marks.length === 0 ? "Click the bars where you would trade." : `${String(marks.length)} circled. Click one again to take it off.`}</p> : null}
      <PricePanel title={props.symbol} symbol={props.symbol} timeframe={timeframe} from={opened - SHOWN * barMs(timeframe)} to={null} height={480} live roomy day={hasDays} circled={marks} {...(marking ? { pick } : {})} />
      {marking && marks.length > 0 ? <SetupPanel symbol={props.symbol} timeframe={timeframe} marks={marks} /> : null}
    </section>
  );
}

/** What is waiting to trade: buyers to the left, sellers to the right, nearest to the price on top. */
function Book(props: { symbol: string }): ReactNode {
  const res = useOrderBook(props.symbol);
  usePolling(res, true, 15_000);
  return (
    <section aria-labelledby="book-h">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="book-h" className="section-h">
          Order book
        </h2>
        <Link to="/app/scenarios/new" className="inline-flex items-center gap-1.5 text-text-2 hover:text-text">
          <Zap aria-hidden size={15} /> Make a scenario from it
        </Link>
      </div>
      {res.state === "loading" ? <Skeleton className="h-40 w-full" /> : null}
      {res.state === "error" ? <Failure what="The order book" error={res.error} retry={res.retry} /> : null}
      {res.state === "ready" ? <Depth b={res.data} /> : null}
    </section>
  );
}
function Depth(props: { b: OrderBook }): ReactNode {
  const { b } = props;
  const most = Math.max(1, ...b.near.flatMap((n) => [n.bid_usd, n.ask_usd]));
  return (
    <div className="grid gap-6">
      <table className="depth num">
        <caption className="sr-only">Dollars waiting to buy and to sell, by distance from the price.</caption>
        <thead>
          <tr>
            <th scope="col">Buyers</th>
            <th scope="col">Within</th>
            <th scope="col">Sellers</th>
          </tr>
        </thead>
        <tbody>
          {b.near.map((n) => (
            <tr key={n.within_pct}>
              <td>
                <span>{shortUsd(n.bid_usd)}</span>
                <i aria-hidden data-side="bid" style={{ transform: `scaleX(${String(n.bid_usd / most)})` }} />
              </td>
              <th scope="row">{n.within_pct}%</th>
              <td>
                <i aria-hidden data-side="ask" style={{ transform: `scaleX(${String(n.ask_usd / most)})` }} />
                <span>{shortUsd(n.ask_usd)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Facts
        items={[
          { label: "Spread", value: `${(b.spread_bps / 100).toFixed(3)}%` },
          { label: "Funding, 8 h", value: `${b.funding_8h_pct.toFixed(4)}%` },
          { label: "Open interest", value: shortUsd(b.open_interest_usd) },
          { label: "Traded today", value: shortUsd(b.volume_24h_usd) },
        ]}
      />
      <p className="text-note text-text-2">Phoenix, right now. Orders can be pulled in an instant.</p>
    </div>
  );
}

function InPools(props: { symbol: string; token: boolean }): ReactNode {
  const pools = usePools("all");
  const tapes = useTapes("all");
  const all = tapes.state === "ready" ? tapes.data : [];
  const mine = pools.state === "ready" ? poolsOf(pools.data, props.symbol) : [];
  if (pools.state === "error") return <Failure what="Its pools" error={pools.error} retry={pools.retry} />;
  // Most markets have no recorded pool; only a token's page says so.
  if (pools.state === "loading" || (mine.length === 0 && !props.token)) return null;
  return (
    <section aria-labelledby="pool-h">
      <h2 id="pool-h" className="section-h">
        Solana pools
      </h2>
      {mine.length === 0 ? <p className="text-text-2">Cognis has not recorded a pool for it.</p> : <PoolRows pools={mine} tapes={all} chart={(p) => <PoolChart pool={p} tapes={all} />} />}
      {props.token && mine.length > 0 ? <p className="mt-2 text-note text-text-2">Matched by symbol. Check the address before you trust a match.</p> : null}
    </section>
  );
}

function Trading(props: { symbol: string }): ReactNode {
  const books = usePlaybooks("all");
  const mine = books.state === "ready" ? books.data.filter((p) => p.universe.includes(props.symbol)) : [];
  if (mine.length === 0) return null;
  return (
    <section aria-labelledby="use-h">
      <h2 id="use-h" className="section-h">
        Your strategies on {props.symbol}
      </h2>
      <div className="flex flex-wrap gap-2">
        {mine.map((p) => (
          <Link key={p.id} to={`/app/playbooks/${p.id}`} className="chip chip-link">
            {p.name}
          </Link>
        ))}
      </div>
    </section>
  );
}

function StoredBars(props: { symbol: string }): ReactNode {
  const stored = useStored("all");
  const download = useDownload();
  const series = stored.state === "ready" ? stored.data.series.filter((s) => s.symbol === props.symbol) : [];
  if (stored.state === "error") return <Failure what="What is stored" error={stored.error} retry={stored.retry} />;
  if (series.length === 0) return null;
  return (
    <section aria-labelledby="st-h">
      <h2 id="st-h" className="section-h">
        Price history
      </h2>
      <ul className="divide-y divide-border border-y border-border">
        {series.map((s) => (
          <li key={s.timeframe} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
            <span className="font-medium">{TIMEFRAMES.find((t) => t.value === s.timeframe)?.label ?? s.timeframe}</span>
            <span className="text-text-2 num">
              {s.bars.toLocaleString("en-US")} bars, {day(s.first)} to {day(s.last)}
            </span>
            <Button kind="secondary" icon={Download} disabled={download.busy} onClick={() => void download.run(s.symbol, s.timeframe)}>
              CSV
            </Button>
          </li>
        ))}
      </ul>
      <Problem error={download.error} />
    </section>
  );
}
