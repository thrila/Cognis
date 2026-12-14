import { useState, type ReactNode } from "react";
import { dexLabel, pairLabel } from "../domain/tapes.js";
import { Droplet, ExternalLink, GitBranch, Plus, Zap } from "lucide-react";
import { Link } from "../components/shell.js";
import { Badge, Button, Empty, Failure, Loading, Section } from "../components/ui.js";
import { PairLogo, usePoolLogos } from "../components/ui/TokenLogo.js";
import { ago, formatPrice, formatUsdText, shortAddress, tickClock } from "../domain/format.js";
import { PRESET_BLURB, scenarioLabel } from "../domain/runs.js";
import { describeStrategy, type StrategySpec } from "../domain/strategy.js";
import { usePools, useScenarios, useStrategies, useStrategy, useTapes } from "../hooks/queries.js";

// The reference screens: pools and tapes, scenarios, strategies. Read-only here; agents write
// strategies and scenarios through MCP, and the recorder writes tapes.

const th = "px-3 py-2 font-medium";

export function PoolsPage(): ReactNode {
  const pools = usePools("all");
  const tapes = useTapes("all");
  const poolLogos = usePoolLogos(pools.state === "ready" ? pools.data.map((p) => p.pool) : []);
  const now = Date.now();
  return (
    <div className="space-y-4 p-3 pb-16">
      <header>
        <h1 className="text-[20px] font-semibold leading-[26px]">Pools & tapes</h1>
        <p className="text-text-2">Long-tail Solana pools, recorded second by second from CoinGecko.</p>
      </header>

      <section aria-labelledby="pools-h" className="overflow-hidden card">
        <h2 id="pools-h" className="px-3 pt-2 text-[13px] font-semibold">
          Pools on the latest tape
        </h2>
        {pools.state === "loading" ? <Loading label="Loading pools" /> : null}
        {pools.state === "error" ? <Failure what="Pools" error={pools.error} retry={pools.retry} /> : null}
        {pools.state === "ready" && pools.data.length === 0 ? <Empty icon={Droplet} title="No pools yet.">Pools appear once a tape is recorded.</Empty> : null}
        {pools.state === "ready" && pools.data.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[14px]">
              <caption className="sr-only">Pools with their last recorded price, liquidity, volume and fee.</caption>
              <thead className="border-b border-border text-[12px] text-text-2">
                <tr>
                  <th scope="col" className={`${th} text-left`}>
                    Pool
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Price
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Liquidity
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    24h volume
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Buys / sells
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Fee
                  </th>
                  <th scope="col" className={`${th} text-left`}>
                    Tape
                  </th>
                </tr>
              </thead>
              <tbody>
                {pools.data.map((p) => (
                  <tr key={`${p.tape}:${p.pool}`} className="h-8 border-b border-border last:border-b-0">
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">
                      <div className="flex items-center gap-2.5">
                        <PairLogo
                          poolAddress={p.pool}
                          baseSymbol={p.base_symbol}
                          quoteSymbol={p.quote_symbol}
                          logos={poolLogos[p.pool]}
                          size={22}
                        />
                        <div className="flex flex-wrap items-center gap-x-2">
                          {pairLabel(p) === null ? null : (
                            <span className="font-medium text-text">
                              {pairLabel(p)}
                              {p.dex === null ? null : <span className="ml-1.5 text-[12px] font-normal text-muted">{dexLabel(p.dex)}</span>}
                            </span>
                          )}
                          <a href={`https://solscan.io/account/${p.pool}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[13px] text-accent-text hover:underline">
                            {shortAddress(p.pool)}
                            <ExternalLink aria-hidden size={12} />
                            <span className="sr-only">(opens Solscan in a new tab)</span>
                          </a>
                          {p.stale_ticks > 0 ? <Badge tone="warn">stale {tickClock(p.stale_ticks)}</Badge> : null}
                        </div>
                      </div>
                    </th>
                    <td className="px-3 text-right num">{formatPrice(p.price_usd)}</td>
                    <td className="px-3 text-right num">{formatUsdText(p.liquidity_usd, 0)}</td>
                    <td className="px-3 text-right num">{formatUsdText(p.volume_24h_usd, 0)}</td>
                    <td className="px-3 text-right num">
                      {p.buys} / {p.sells}
                    </td>
                    <td className="px-3 text-right num">{(p.fee_bps / 100).toFixed(2)}%</td>
                    <td className="px-3 font-mono text-[12px]">{p.tape}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="tapes-h" className="overflow-hidden card">
        <h2 id="tapes-h" className="px-3 pt-2 text-[13px] font-semibold">
          Tapes
        </h2>
        {tapes.state === "loading" ? <Loading label="Loading tapes" /> : null}
        {tapes.state === "error" ? <Failure what="Tapes" error={tapes.error} retry={tapes.retry} /> : null}
        {tapes.state === "ready" && tapes.data.length === 0 ? <p className="px-3 py-3 text-text-2">No tapes yet.</p> : null}
        {tapes.state === "ready" && tapes.data.length > 0 ? (
          <ul className="divide-y divide-border">
            {tapes.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <span className="font-medium">{t.name}</span>
                <span className="font-mono text-[12px] text-text-2">{t.id}</span>
                <Badge tone={t.status === "done" ? "gain" : "neutral"}>{t.status}</Badge>
                <span className="text-[13px] text-text-2">
                  {t.pools.length} pools · {t.last_tick === null ? "no ticks yet" : `${tickClock(t.last_tick + 1)} long`} · {ago(t.started_at, now)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

export function ScenariosPage(props: { search: string }): ReactNode {
  const scenarios = useScenarios("all");
  const saved = new URLSearchParams(props.search).get("saved");
  return (
    <div className="space-y-4 p-3 pb-16">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold leading-[26px]">Scenarios</h1>
          <p className="text-text-2">A scenario is a list of shocks played over a tape. Draw one here, or have your agent call create_scenario.</p>
        </div>
        <Button kind="primary" icon={Plus} href="/app/scenarios/new">
          New scenario
        </Button>
      </header>
      {saved === null ? null : (
        <p role="status" className="rounded-[10px] border border-gain/40 bg-gain/6 px-3 py-2">
          Saved as <span className="font-mono text-[13px]">{saved}</span>. Pick it under Scenario when you{" "}
          <Link to="/app/runs" className="text-accent-text hover:underline">
            start a run
          </Link>
          .
        </p>
      )}
      {scenarios.state === "loading" ? <Loading label="Loading scenarios" /> : null}
      {scenarios.state === "error" ? <Failure what="Scenarios" error={scenarios.error} retry={scenarios.retry} /> : null}
      {scenarios.state === "ready" ? (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Preset scenarios">
            {[...scenarios.data.presets, "holdout"].map((p) => (
              <li key={p} className="card p-3">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                  <Zap aria-hidden size={16} strokeWidth={1.75} className="text-accent-text" />
                  {scenarioLabel(p)}
                </h2>
                <p className="mt-1 text-[13px] text-text-2">{PRESET_BLURB[p] ?? ""}</p>
              </li>
            ))}
          </ul>
          <section aria-labelledby="saved-h" className="card">
            <h2 id="saved-h" className="px-3 pt-2 text-[13px] font-semibold">
              Yours
            </h2>
            {scenarios.data.saved.length === 0 ? (
              <p className="px-3 py-3 text-text-2">None saved yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {scenarios.data.saved.map((s) => (
                  <li key={`${s.id}@${String(s.version)}`} className="flex items-center gap-3 px-3 py-2">
                    <span className="font-medium">{s.name}</span>
                    <span className="font-mono text-[12px] text-text-2">
                      {s.id}@{s.version}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

export function useStrategiesPage(): { canvas: ReactNode; inspector: ReactNode } {
  const list = useStrategies("all");
  const [chosen, setChosen] = useState<string | null>(null);
  const first = list.state === "ready" ? list.data[0] : undefined;
  const ref = chosen ?? (first === undefined ? null : `${first.id}@${String(first.version)}`);
  const detail = useStrategy(ref);

  const canvas = (
    <div className="space-y-4 p-3 pb-16">
      <header>
        <h1 className="text-[20px] font-semibold leading-[26px]">Strategies</h1>
        <p className="text-text-2">Rules your agent wrote with create_strategy. Each change is a new version.</p>
      </header>
      {list.state === "loading" ? <Loading label="Loading strategies" /> : null}
      {list.state === "error" ? <Failure what="Strategies" error={list.error} retry={list.retry} /> : null}
      {list.state === "ready" && list.data.length === 0 ? (
        <Empty icon={GitBranch} title="No strategies yet.">
          Have your agent call create_strategy. See{" "}
          <Link to="/app/connect" className="text-accent-text hover:underline">
            Connect an agent
          </Link>
          .
        </Empty>
      ) : null}
      {list.state === "ready" && list.data.length > 0 ? (
        <ul className="overflow-hidden card" aria-label="Your strategies">
          {list.data.map((s) => {
            const r = `${s.id}@${String(s.version)}`;
            const on = r === ref;
            return (
              <li key={r} className="border-b border-border last:border-b-0">
                <button type="button" aria-pressed={on} onClick={() => setChosen(r)} className={`flex h-8 w-full items-center gap-3 px-3 text-left hover:bg-text/4 ${on ? "bg-accent/8" : ""}`}>
                  <span className="font-medium">{s.name}</span>
                  <span className="font-mono text-[12px] text-text-2">{r}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );

  const inspector = (
    <Section title={detail.state === "ready" && ref !== null ? `${detail.data.name} v${String(detail.data.version)}` : "Strategy"}>
      {ref === null ? <p className="text-text-2">Pick a strategy.</p> : null}
      {ref !== null && detail.state === "loading" ? <Loading label="Loading the strategy" /> : null}
      {detail.state === "error" ? <Failure what="The strategy" error={detail.error} retry={detail.retry} /> : null}
      {ref !== null && detail.state === "ready" ? <StrategyRules spec={detail.data.spec} createdBy={detail.data.createdBy} /> : null}
    </Section>
  );
  return { canvas, inspector };
}

const createdByText = (by: string | undefined): string =>
  by === undefined ? "" : by === "http" ? "Created through the HTTP API" : `Created by ${by}, over MCP`;

function StrategyRules(props: { spec: StrategySpec; createdBy: string | undefined }): ReactNode {
  const [json, setJson] = useState(false);
  return (
    <div className="space-y-4">
      {json ? (
        <pre tabIndex={0} aria-label="Strategy JSON" className="max-h-[70vh] overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[13px] leading-[20px]">
          {JSON.stringify(props.spec, null, 2)}
        </pre>
      ) : (
        describeStrategy(props.spec).map((g) => (
          <div key={g.title}>
            <h3 className="text-[13px] font-semibold">{g.title}</h3>
            <ul className="mt-1 space-y-1">
              {g.lines.map((l) => (
                <li key={l} className="flex gap-2 text-[14px] leading-5">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                  {l}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
        <span className="text-[12px] text-text-2">{createdByText(props.createdBy)}</span>
        <button type="button" aria-pressed={json} onClick={() => setJson((v) => !v)} className="h-8 rounded-full px-3 text-[13px] text-accent-text hover:bg-accent/10">
          {json ? "Show rules" : "Show JSON"}
        </button>
      </div>
    </div>
  );
}
