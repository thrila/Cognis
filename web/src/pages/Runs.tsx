import { useState, type FormEvent, type ReactNode } from "react";
import { Activity, Columns, Play } from "lucide-react";
import { Link } from "../components/shell.js";
import { Badge, Button, Empty, Failure, Loading, cx } from "../components/ui.js";
import { ago } from "../domain/format.js";
import { MAX_COMPARED, scenarioLabel } from "../domain/runs.js";
import { navigate, useStartRun } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useNames, useRuns, useScenarios, useStrategies, useTapes } from "../hooks/queries.js";

// Runs: start one, see them all, pick up to four to compare.

export function RunsPage(): ReactNode {
  const runs = useRuns("all");
  const names = useNames();
  usePolling(runs, runs.state === "ready" && runs.data.some((r) => r.status === "running"));
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string): void => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_COMPARED ? p : [...p, id]));
  const now = Date.now();

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 pb-16">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold leading-[28px] tracking-[-0.01em]">Runs</h1>
          <p className="text-text-2">Replay a strategy on a recorded tape under a scenario.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[13px] text-text-2" aria-live="polite">
            {picked.length === 0 ? "Tick two to four finished runs to compare them." : picked.length === 1 ? "Tick one more to compare." : `${String(picked.length)} picked.`}
          </span>
          <Button kind="primary" icon={Columns} disabled={picked.length < 2} onClick={() => navigate(`/app/compare?runs=${picked.join(",")}`)}>
            Compare
          </Button>
        </div>
      </div>

      <StartRun />

      <section aria-labelledby="runs-h" className="overflow-hidden card">
        <h2 id="runs-h" className="sr-only">
          Your runs
        </h2>
        {runs.state === "loading" ? <Loading label="Loading runs" /> : null}
        {runs.state === "error" ? <Failure what="Your runs" error={runs.error} retry={runs.retry} /> : null}
        {runs.state === "ready" && runs.data.length === 0 ? (
          <Empty icon={Activity} title="No runs yet.">
            Start one above, or ask your agent to call start_run.
          </Empty>
        ) : null}
        {runs.state === "ready" && runs.data.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <caption className="sr-only">Your runs, newest first. Tick up to four to compare.</caption>
              <thead className="border-b border-border text-left text-[12px] text-text-2">
                <tr>
                  <th scope="col" className="w-10 px-3 py-2 font-medium">
                    <span className="sr-only">Compare</span>
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Scenario
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Strategy
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Tape
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Started
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.data.map((r) => {
                  const on = picked.includes(r.id);
                  const full = !on && picked.length >= MAX_COMPARED;
                  return (
                    <tr key={r.id} className={cx("h-10 border-b border-border last:border-b-0 hover:bg-text/4", on && "bg-accent/6")}>
                      <td className="px-3">
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--accent)]"
                          checked={on}
                          disabled={r.status !== "done" || full}
                          onChange={() => toggle(r.id)}
                          aria-label={`Compare ${scenarioLabel(r.scenario)} run ${r.id}`}
                          title={full ? `At most ${String(MAX_COMPARED)} runs` : r.status !== "done" ? "Only finished runs" : undefined}
                        />
                      </td>
                      <td className="px-2">
                        <Link to={`/app/runs/${r.id}`} className="font-medium text-accent hover:underline">
                          {scenarioLabel(r.scenario)}
                        </Link>
                        <span className="ml-2 font-mono text-[11px] text-text-2">{r.id}</span>
                      </td>
                      <td className="px-2">{names.strategy(r.strategy)}</td>
                      <td className="px-2">{names.tape(r.tape)}</td>
                      <td className="px-2">
                        <Badge tone={r.status === "done" ? "gain" : r.status === "failed" ? "loss" : "neutral"}>{r.status}</Badge>
                      </td>
                      <td className="px-3 text-right text-text-2">{ago(r.created_at, now)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

const field = "h-8 w-full rounded-md border border-control-border bg-surface px-2 text-[14px]";

function StartRun(): ReactNode {
  const strategies = useStrategies("all");
  const tapes = useTapes("all");
  const scenarios = useScenarios("all");
  const start = useStartRun();
  const [strategy, setStrategy] = useState("");
  const [tape, setTape] = useState("");
  const [scenario, setScenario] = useState("calm");

  const strategyList = strategies.state === "ready" ? strategies.data : [];
  const tapeList = tapes.state === "ready" ? tapes.data.filter((t) => t.status === "done") : [];
  const chosenStrategy = strategy !== "" ? strategy : strategyList[0] === undefined ? "" : `${strategyList[0].id}@${String(strategyList[0].version)}`;
  const chosenTape = tape !== "" ? tape : (tapeList[0]?.id ?? "");
  const presets = scenarios.state === "ready" ? [...scenarios.data.presets, "holdout"] : ["calm"];
  const saved = scenarios.state === "ready" ? scenarios.data.saved : [];

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void start.run({ strategy: chosenStrategy, tape: chosenTape, scenario });
  };
  const nothing = strategies.state === "ready" && strategyList.length === 0;
  const loading = strategies.state === "loading" || tapes.state === "loading" || scenarios.state === "loading";
  const noTape = tapes.state === "ready" && tapeList.length === 0;
  const failed = [strategies, tapes, scenarios].find((r) => r.state === "error");

  return (
    <form onSubmit={submit} className="card p-3" aria-labelledby="start-h">
      <h2 id="start-h" className="mb-2 text-[13px] font-semibold">
        Start a run
      </h2>
      {loading ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]" aria-busy="true" aria-label="Loading the form">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-8 rounded-md" />
          ))}
        </div>
      ) : failed !== undefined && failed.state === "error" ? (
        <Failure what="The run options" error={failed.error} retry={failed.retry} />
      ) : noTape ? (
        <p className="text-text-2">No finished tape yet. A tape is recorded market data; runs replay one. See Pools &amp; tapes.</p>
      ) : nothing ? (
        <p className="text-text-2">
          No strategies yet. Have your agent call <code className="font-mono">create_strategy</code>, or see{" "}
          <Link to="/app/connect" className="text-accent hover:underline">
            Connect an agent
          </Link>
          .
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <div className="space-y-1">
            <label htmlFor="start-strategy" className="block text-[12px] font-medium text-text-2">
              Strategy
            </label>
            <select id="start-strategy" className={field} value={chosenStrategy} onChange={(e) => setStrategy(e.target.value)}>
              {strategyList.map((s) => (
                <option key={s.id} value={`${s.id}@${String(s.version)}`}>
                  {s.name} v{s.version}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="start-tape" className="block text-[12px] font-medium text-text-2">
              Tape
            </label>
            <select id="start-tape" className={field} value={chosenTape} onChange={(e) => setTape(e.target.value)}>
              {tapeList.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="start-scenario" className="block text-[12px] font-medium text-text-2">
              Scenario
            </label>
            <select id="start-scenario" className={field} value={scenario} onChange={(e) => setScenario(e.target.value)}>
              <optgroup label="Presets">
                {presets.map((p) => (
                  <option key={p} value={p}>
                    {scenarioLabel(p)}
                  </option>
                ))}
              </optgroup>
              {saved.length === 0 ? null : (
                <optgroup label="Yours">
                  {saved.map((s) => (
                    <option key={s.id} value={`${s.id}@${String(s.version)}`}>
                      {s.name} v{s.version}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <Button kind="primary" type="submit" icon={Play} busy={start.busy} disabled={chosenStrategy === "" || chosenTape === ""}>
            Start run
          </Button>
        </div>
      )}
      {start.error === null ? null : (
        <p role="alert" className="mt-2 text-loss">
          {start.error.message} {start.error.fix ?? ""}
        </p>
      )}
    </form>
  );
}
