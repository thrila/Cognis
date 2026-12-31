import { useState, type ReactNode } from "react";
import { GitBranch, Plus, Zap } from "lucide-react";
import { Link } from "../components/shell.js";
import { Button, Empty, Failure, Loading, Section } from "../components/ui.js";
import { PRESET_BLURB, scenarioLabel } from "../domain/runs.js";
import { describeStrategy, type StrategySpec } from "../domain/strategy.js";
import { useScenarios, useStrategies, useStrategy } from "../hooks/queries.js";

// The reference screens for recorded pools: their scenarios and strategies. Agents write both.

export function PoolScenariosPage(props: { search: string }): ReactNode {
  const scenarios = useScenarios("all");
  const saved = new URLSearchParams(props.search).get("saved");
  const own = scenarios.state === "ready" ? scenarios.data.saved.filter((x) => x.kind === "pool") : [];
  return (
    <div className="space-y-4 p-3 pb-16">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-head font-semibold leading-[26px]">Recorded pools</h1>
          <p className="text-text-2">Rug pulls, drained liquidity and inflated volume, played over a Solana pool as it was recorded.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button kind="ghost" icon={Plus} href="/app/scenarios/pools/new">
            New scenario
          </Button>
          <Button kind="primary" href="/app/runs">
            Runs
          </Button>
        </div>
      </header>
      {saved === null ? null : (
        <p role="status" className="rounded-card border border-gain/40 bg-gain/6 px-3 py-2">
          Saved as <span className="font-mono text-note">{saved}</span>. Pick it under Scenario when you{" "}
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
                <h2 className="flex items-center gap-2 text-lead font-semibold">
                  <Zap aria-hidden size={16} strokeWidth={1.75} className="text-accent-text" />
                  {scenarioLabel(p)}
                </h2>
                <p className="mt-1 text-note text-text-2">{PRESET_BLURB[p] ?? ""}</p>
              </li>
            ))}
          </ul>
          <section aria-labelledby="saved-h" className="card">
            <h2 id="saved-h" className="px-3 pt-2 text-note font-semibold">
              Yours
            </h2>
            {own.length === 0 ? (
              <p className="px-3 py-3 text-text-2">None saved yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {own.map((s) => (
                  <li key={`${s.id}@${String(s.version)}`} className="flex items-center gap-3 px-3 py-2">
                    <span className="font-medium">{s.name}</span>
                    <span className="font-mono text-small text-text-2">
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

export function useStrategiesPage(search: string): { canvas: ReactNode; inspector: ReactNode } {
  const list = useStrategies("all");
  const [chosen, setChosen] = useState<string | null>(() => new URLSearchParams(search).get("open"));
  const first = list.state === "ready" ? list.data[0] : undefined;
  const ref = chosen ?? (first === undefined ? null : `${first.id}@${String(first.version)}`);
  const detail = useStrategy(ref);

  const canvas = (
    <div className="space-y-4 p-3 pb-16">
      <header>
        <h1 className="text-head font-semibold leading-[26px]">For recorded pools</h1>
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
                  <span className="font-mono text-small text-text-2">{r}</span>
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
        <pre tabIndex={0} aria-label="Strategy JSON" className="max-h-[70vh] overflow-auto rounded-item bg-surface-2 p-3 font-mono text-note leading-[20px]">
          {JSON.stringify(props.spec, null, 2)}
        </pre>
      ) : (
        describeStrategy(props.spec).map((g) => (
          <div key={g.title}>
            <h3 className="text-note font-semibold">{g.title}</h3>
            <ul className="mt-1 space-y-1">
              {g.lines.map((l) => (
                <li key={l} className="flex gap-2 text-body leading-5">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                  {l}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
        <span className="text-small text-text-2">{createdByText(props.createdBy)}</span>
        <button type="button" aria-pressed={json} onClick={() => setJson((v) => !v)} className="h-8 rounded-button px-3 text-note text-accent-text hover:bg-accent/10">
          {json ? "Show rules" : "Show JSON"}
        </button>
      </div>
    </div>
  );
}
