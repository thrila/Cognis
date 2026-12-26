import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Bot, Check, FlaskConical, LayoutGrid, Play, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import type { Backtest, Guardrails, Match, Program, Readiness } from "../api/schemas.js";
import { BacktestView, marksOf, money, VERDICT } from "../components/backtest.js";
import { Facts, Meter, PageHead, Problem, Segmented } from "../components/controls.js";
import { GuardrailSliders } from "../components/guardrails.js";
import { StepTabs } from "../components/path.js";
import { PricePanel } from "./PricePanel.js";
import { PumpRow, StrategyRow } from "./Desk.js";
import { hunting } from "../components/hunt.js";
import { VenueSwitch } from "../components/venue.js";
import { PRESETS } from "../domain/hunt.js";
import { newStrategy, pumpWords } from "../domain/venue.js";
import { ProofView } from "../components/proof.js";
import { Link } from "../components/shell.js";
import { SetupSketch } from "../components/sketch.js";
import { SweepView } from "../components/sweep.js";
import { Badge, Button, cx, Failure, IconButton, Loading, Signed } from "../components/ui.js";
import { Working } from "../components/working.js";
import { controlsFor, fit, same } from "../domain/guardrails.js";
import { METRICS, OPS, readOut, rulesOf, TEMPLATES, TIMEFRAMES, type Rule, type Spec } from "../domain/playbook.js";
import { hoursOf, isStep, share, STEPS, timeLeft, type Step } from "../domain/steps.js";
import type { Test } from "../domain/sweep.js";
import { proofKey, replaceUrl, useLaunch, useProve, useSavedPlaybook, useSaveStrategy, useSweep, useValidate, type Launch } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useConnections, useDeployments, useHunts, useMarkets, usePlaybook, usePlaybooks, usePrograms, useReadiness } from "../hooks/queries.js";

// Strategies: the list with each one's next step, and one strategy as five steps in order:
// build, test, validate, paper, live. ("Playbook" is the same thing's name in the API.)

export function PlaybooksPage(): ReactNode {
  const list = usePlaybooks("all");
  const runs = useDeployments("all");
  const hunts = useHunts("all");
  usePolling(hunts, hunts.state === "ready" && hunts.data.some(hunting), 15_000);
  const rows = [
    ...(list.state === "ready" ? list.data.map((p) => ({ id: p.id, at: p.created_at, node: <StrategyRow p={p} runs={runs.state === "ready" ? runs.data : []} /> })) : []),
    ...(hunts.state === "ready" ? hunts.data.map((h) => ({ id: h.id, at: h.created_at, node: <PumpRow h={h} /> })) : []),
  ].sort((a, b) => b.at - a.at);
  return (
    <div className="screen">
      <PageHead
        title="Strategies"
        actions={
          <>
            <Button kind="ghost" icon={Bot} href="/app/connect">
              Ask my agent
            </Button>
            <Button kind="primary" icon={Plus} href="/app/playbooks/new">
              New strategy
            </Button>
          </>
        }
      />
      {list.state === "loading" ? <Loading label="Loading strategies" rows={3} /> : null}
      {list.state === "error" ? <Failure what="Your strategies" error={list.error} retry={list.retry} /> : null}
      {hunts.state === "error" ? <Failure what="Your Pump.fun strategies" error={hunts.error} retry={hunts.retry} /> : null}
      {rows.length === 0 ? null : (
        <ul className="divide-y divide-border border-y border-border" aria-label="Your strategies">
          {rows.map((r) => (
            <li key={r.id}>{r.node}</li>
          ))}
        </ul>
      )}
      <section aria-labelledby="tpl-h">
        <h2 id="tpl-h" className="section-h">
          Start on Garuda
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {TEMPLATES.map((t) => (
            <li key={t.id}>
              <Link to={newStrategy("garuda", t.id)} className="setup">
                <SetupSketch id={t.id} />
                <span className="mt-4 block text-[16px] font-semibold">{t.title}</span>
                <span className="mt-0.5 block text-text-2">{t.idea}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[13px] text-text-2">Most of these lost money over the last 90 days. Change them.</p>
      </section>
      <section aria-labelledby="pump-h">
        <h2 id="pump-h" className="section-h">
          Start on Pump.fun
        </h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {PRESETS.map((p) => (
            <li key={p.id}>
              <Link to={newStrategy("pumpfun", p.id)} className="setup">
                <span className="block text-[16px] font-semibold">{p.label}</span>
                <span className="mt-0.5 block text-text-2">{pumpWords(p.spec)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const stepIn = (search: string): Step => {
  const v = new URLSearchParams(search).get("step");
  return isStep(v) ? v : "build";
};

export function NewPlaybookPage(props: { search: string }): ReactNode {
  const from = new URLSearchParams(props.search).get("from");
  const spec = (TEMPLATES.find((t) => t.id === from) ?? TEMPLATES[0])?.spec;
  return spec === undefined ? null : <Builder key={from ?? "new"} initial={spec} saved={null} tier={null} step="build" />;
}

export function PlaybookPage(props: { id: string; search: string }): ReactNode {
  const p = usePlaybook(props.id);
  if (p.state === "loading") return <Loading label="Loading the strategy" />;
  if (p.state === "error") return <Failure what="This strategy" error={p.error} retry={p.retry} />;
  return <Builder key={`${p.data.id}@${String(p.data.version)}`} initial={p.data.spec} saved={`${p.data.id}@${String(p.data.version)}`} tier={p.data.validated_on} step={stepIn(props.search)} />;
}

function Builder(props: { initial: Spec; saved: string | null; tier: string | null; step: Step }): ReactNode {
  const id = useId();
  const [spec, setSpec] = useState<Spec>(props.initial);
  const [tier, setTier] = useState(props.tier ?? "squire");
  // Null: the account's own default guardrails.
  const [policy, setPolicy] = useState<Guardrails | null>(null);
  const [step, setStep] = useState<Step>(props.step);
  const programs = usePrograms("all");
  const prove = useProve();
  const saved = useSavedPlaybook(props.saved === null ? null : { ref: props.saved, key: JSON.stringify(props.initial) });
  const keep = useSaveStrategy(saved.save);
  const ref = saved.key === JSON.stringify(spec) ? saved.ref : null;
  const readiness = useReadiness(ref === null ? null : `${ref} ${tier}`);
  usePolling(readiness, step === "paper", 15_000);
  const ready = ref !== null && readiness.state === "ready" ? readiness.data : null;
  const reload = readiness.state === "ready" ? readiness.refresh : null;
  // Validating saves first, which is when readiness begins to load: by the time it ends, the
  // function to reload it is a newer one than when the button was pressed.
  const latest = useRef(reload);
  latest.current = reload;
  const validate = useValidate(
    saved.save,
    useCallback(() => latest.current?.(), []),
  );
  const fresh = prove.proof !== null && prove.proof.key === proofKey(spec, policy) && prove.proof.backtest.program.id === tier;
  const profitable = fresh && prove.proof?.backtest.result.net_pnl.startsWith("-") === false && prove.proof.backtest.result.trades > 0;
  const go = (s: Step): void => {
    setStep(s);
    replaceUrl(s);
  };
  const test = (s = spec, t = tier, p = policy): void => {
    go("test");
    void prove.run(s, t, p);
  };
  const all = programs.state === "ready" ? programs.data.programs : [];
  const program = all.find((p) => p.id === tier) ?? null;
  const move = (next: string): void => {
    const p = all.find((x) => x.id === next);
    const kept = policy === null || p === undefined ? null : fit(policy, p);
    setTier(next);
    setPolicy(kept);
    if (prove.proof !== null) test(spec, next, kept);
  };
  const passed = ready?.validation?.result.passed === true;
  const done = STEPS.filter((s) => (s === "build" && ref !== null) || (s === "test" && (profitable || passed)) || (s === "validate" && passed) || (s === "paper" && ready?.paper?.passed === true));

  return (
    <div className="screen !gap-6">
      {props.saved === null && saved.ref === null ? <VenueSwitch at="garuda" /> : null}
      <PageHead
        title={spec.name === "" ? "Untitled" : spec.name}
        actions={
          <Button kind="ghost" icon={ref === null ? Save : Check} busy={keep.busy} disabled={ref !== null} onClick={() => void keep.run(spec)}>
            {ref === null ? "Save" : "Saved"}
          </Button>
        }
      >
        {readOut(spec)}
        <Problem error={keep.error} />
      </PageHead>
      <StepTabs id={id} value={step} done={done} change={go} />
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${step}`}>
        {step === "build" ? (
          <form
            className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"
            onSubmit={(e) => {
              e.preventDefault();
              test();
            }}
          >
            <div className="panel space-y-6">
              <Rules spec={spec} change={setSpec} />
            </div>
            <div className="grid gap-4 lg:sticky lg:top-16">
              <Guards programs={all} program={program} policy={policy} move={move} change={setPolicy} />
              {programs.state === "error" ? <Failure what="The accounts" error={programs.error} retry={programs.retry} /> : null}
              <Button kind="primary" size="large" type="submit" icon={FlaskConical} busy={prove.busy}>
                Run the backtest
              </Button>
            </div>
          </form>
        ) : null}
        {step === "test" ? <TestStep spec={spec} tier={tier} policy={policy} prove={prove} fresh={fresh} test={() => test()} move={move} next={() => go("validate")} use={(t) => {
          const s: Spec = { ...spec, symbol: t.symbol, timeframe: t.timeframe, exit: { ...spec.exit, stop_loss_pct: t.stop_loss_pct, take_profit_pct: t.take_profit_pct } };
          setSpec(s);
          test(s);
        }} /> : null}
        {step === "validate" ? <ValidateStep ready={ready} program={program} busy={validate.busy} run={() => void validate.run(spec, tier, policy)} next={() => go("paper")} error={<Problem error={validate.error} />} /> : null}
        {step === "paper" ? <PaperStep spec={spec} ready={ready} program={program} policy={policy} save={saved.save} back={() => go("validate")} next={() => go("live")} /> : null}
        {step === "live" ? <LiveStep spec={spec} ready={ready} save={saved.save} go={go} /> : null}
      </div>
    </div>
  );
}

/** Which account's limits to trade under, and how far inside them to stay. */
function Guards(props: { programs: readonly Program[]; program: Program | null; policy: Guardrails | null; move: (id: string) => void; change: (g: Guardrails | null) => void }): ReactNode {
  const { program, policy } = props;
  if (program === null) return <Loading label="Loading guardrails" rows={4} />;
  const value = policy ?? program.guardrails;
  return (
    <section aria-labelledby="grd-h" className="panel">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="grd-h" className="text-[17px] font-semibold">
          Guardrails
        </h2>
        <span className="flex items-center gap-2">
          {policy === null ? null : (
            <Button kind="ghost" onClick={() => props.change(null)}>
              Reset
            </Button>
          )}
          <select aria-label="Account" className="field !w-auto" value={program.id} onChange={(e) => props.move(e.target.value)}>
            {props.programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}, {money(p.account_size)}
              </option>
            ))}
          </select>
        </span>
      </div>
      <GuardrailSliders program={program} value={value} change={(g) => props.change(same(g, program.guardrails) ? null : g)} />
    </section>
  );
}

function TestStep(props: { spec: Spec; tier: string; policy: Guardrails | null; prove: ReturnType<typeof useProve>; fresh: boolean; test: () => void; move: (id: string) => void; next: () => void; use: (t: Test) => void }): ReactNode {
  const { prove, fresh } = props;
  const [view, setView] = useState<"one" | "many">("one");
  if (prove.busy)
    return (
      <Working
        title={`Testing ${props.spec.symbol} on ${props.spec.timeframe} bars`}
        steps={[
          { label: "Every account size", state: prove.phase === "tiers" ? "now" : "done" },
          { label: "Full run with your guardrails", state: prove.phase === "full" ? "now" : "next" },
        ]}
      />
    );
  if (prove.proof === null)
    return (
      <div className="grid justify-items-start gap-4 py-8">
        <p className="display text-[24px] leading-7">Run it over up to 3,000 past bars, fees included.</p>
        <Button kind="primary" size="large" icon={FlaskConical} onClick={props.test}>
          Run the backtest
        </Button>
        <Problem error={prove.error} />
      </div>
    );
  return (
    <div className="grid gap-7">
      <Segmented label="View" value={view} options={[{ value: "one", label: "This version" }, { value: "many", label: "Compare versions" }]} change={setView} />
      <Problem error={prove.error} />
      {fresh ? null : (
        <div className="need">
          <span>You changed something. These results are from before.</span>
          <Button kind="primary" onClick={props.test}>
            Test again
          </Button>
        </div>
      )}
      <div hidden={view !== "one"} className={cx("space-y-10", !fresh && "opacity-60")}>
        <Tested backtest={prove.proof.backtest} />
        <Tiers match={prove.proof.match} shown={props.tier} pick={props.move} />
      </div>
      <div hidden={view !== "many"}>
        <Compare spec={props.spec} tier={props.tier} policy={props.policy} use={(t) => {
          setView("one");
          props.use(t);
        }} />
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-6">
        <Button kind="primary" size="large" icon={ShieldCheck} disabled={!fresh} onClick={props.next}>
          Next: validate
        </Button>
      </div>
    </div>
  );
}

const POPULAR = ["BTC", "ETH", "SOL"];
/** The same rules with other stops, targets, markets and bars, all at once. */
function Compare(props: { spec: Spec; tier: string; policy: Guardrails | null; use: (t: Test) => void }): ReactNode {
  const { spec } = props;
  const markets = useMarkets("all");
  const tradable = markets.state === "ready" ? markets.data.filter((m) => m.tradable).map((m) => m.symbol) : [];
  const offered = [...new Set([spec.symbol, ...POPULAR.filter((s) => tradable.includes(s))])].slice(0, 4);
  const [symbols, setSymbols] = useState<readonly string[]>([spec.symbol]);
  const [frames, setFrames] = useState<readonly string[]>([spec.timeframe]);
  const sweep = useSweep();
  const plan = symbols.flatMap((symbol) => frames.map((timeframe) => ({ symbol, timeframe })));
  const flip = (list: readonly string[], v: string, most: number): readonly string[] => (list.includes(v) ? (list.length === 1 ? list : list.filter((x) => x !== v)) : [...list, v].slice(-most));
  const key = proofKey(spec, props.policy) + props.tier;
  const run = sweep.sweep;
  const old = run !== null && run.key !== key;
  const chips = (label: string, all: readonly string[], on: readonly string[], set: (v: string) => void): ReactNode => (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {all.map((v) => (
        <button key={v} type="button" aria-pressed={on.includes(v)} disabled={sweep.busy} onClick={() => set(v)} className="chip">
          {v}
        </button>
      ))}
    </div>
  );
  return (
    <section aria-label="Compare versions">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-3">
          <p className="text-text-2">Your rules with nine stop and target pairs, on each market you pick.</p>
          {chips("Markets", offered, symbols, (v) => setSymbols(flip(symbols, v, 4)))}
          {chips("Bars", TIMEFRAMES.map((t) => t.value), frames, (v) => setFrames(flip(frames, v, 2)))}
        </div>
        <Button kind="secondary" icon={LayoutGrid} busy={sweep.busy} onClick={() => void sweep.run(key, spec, props.tier, props.policy, plan.slice(0, 4))}>
          {sweep.busy ? `Testing ${run?.now ?? ""}` : `Run ${String(Math.min(4, plan.length) * 9)} backtests`}
        </Button>
      </div>
      {plan.length > 4 ? <p className="mt-2 text-[13px] text-text-2">Four market and bar pairs at a time: {plan.slice(0, 4).map((p) => `${p.symbol} ${p.timeframe}`).join(", ")}.</p> : null}
      <div className="mt-3">
        <Problem error={sweep.error} />
      </div>
      {run === null ? null : (
        <div className={cx("mt-6", old && "opacity-60")}>
          {sweep.busy ? <Meter label="Markets tested" live value={share(run.parts.length, run.total)} left={`${String(run.parts.length * 9)} of ${String(run.total * 9)} backtests`} right={run.now ?? ""} /> : null}
          <div className="mt-5">
            <SweepView parts={run.parts} waiting={sweep.busy} {...(sweep.busy || old ? {} : { use: props.use })} />
          </div>
        </div>
      )}
    </section>
  );
}

function ValidateStep(props: { ready: Readiness | null; program: Program | null; busy: boolean; run: () => void; next: () => void; error: ReactNode }): ReactNode {
  const v = props.ready?.validation ?? null;
  if (props.busy) return <Working title="Testing on data it has not seen" steps={[{ label: "Three rounds, then the sealed last fifth", state: "now" }]} />;
  if (v === null)
    return (
      <div className="grid justify-items-start gap-4 py-8">
        <p className="display max-w-xl text-[24px] leading-7">A backtest can flatter rules you tuned to it. This one plays them on data they never saw.</p>
        <Button kind="primary" size="large" icon={ShieldCheck} disabled={props.program === null} onClick={props.run}>
          Validate on {props.program?.name ?? "this account"}
        </Button>
        {props.error}
      </div>
    );
  const passed = v.result.passed;
  return (
    <div className="grid gap-6">
      <ProofView validation={v} />
      {props.error}
      <div className="flex flex-wrap gap-2">
        {passed ? (
          <Button kind="primary" size="large" onClick={props.next}>
            Next: 12 hours on paper
          </Button>
        ) : null}
        <Button kind={passed ? "ghost" : "secondary"} size="large" onClick={props.run}>
          Validate again
        </Button>
      </div>
    </div>
  );
}

/** The guardrails a run will really use. */
function Using(props: { program: Program; policy: Guardrails }): ReactNode {
  return <Facts items={controlsFor(props.program).map((c) => ({ label: c.label, value: c.show(props.policy[c.key]) }))} />;
}

function PaperStep(props: { spec: Spec; ready: Readiness | null; program: Program | null; policy: Guardrails | null; save: ReturnType<typeof useSavedPlaybook>["save"]; back: () => void; next: () => void }): ReactNode {
  const { ready, program } = props;
  const launch = useLaunch(props.save);
  const connections = useConnections("all");
  const boxes = connections.state === "ready" ? connections.data.connections.filter((c) => c.mode === "sandbox") : [];
  const passed = ready?.validation?.result.passed === true;
  const paper = passed ? ready.paper : null;
  const running = paper?.runs.filter((r) => r.status === "active") ?? [];
  if (program === null) return <Loading label="Loading" rows={3} />;
  const start = (how: Launch): void => void launch.run(props.spec, how);
  const go: Launch = { mode: "paper", program: program.id, ...(passed || props.policy === null ? {} : { policy: props.policy }) };
  return (
    <div className="grid gap-7">
      {paper === null || paper.runs.length === 0 ? null : (
        <ul className="grid gap-3">
          {paper.runs.map((r) => (
            <li key={r.deployment}>
              <Link to={`/app/desk/${r.deployment}`} className="run-card">
                <span className="grid gap-3">
                  <Meter label="Paper time" live={r.status === "active"} done={r.passed} value={share(r.ran_ms, paper.needs_ms)} left={r.passed ? "Trial passed" : `${hoursOf(paper.needs_ms)} hours on paper`} right={timeLeft(r.ran_ms, paper.needs_ms)} />
                  <span className="text-[13px] text-text-2">{r.passed ? "" : r.waiting_for.join(" ")}</span>
                </span>
                <span className="flex items-center justify-between gap-4">
                  <span className="num">{r.closed_trades} closed trades</span>
                  <Signed value={r.net_pnl} text={money(r.net_pnl.replace("-", ""))} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {paper?.passed === true ? (
        <div>
          <Button kind="primary" size="large" onClick={props.next}>
            Next: go live
          </Button>
        </div>
      ) : running.length > 0 ? null : (
        <section className="panel grid gap-5" aria-labelledby="pap-h">
          <div>
            <h2 id="pap-h" className="display text-[22px] leading-7">
              {passed ? "Run it for 12 hours on live prices" : "Practice run"}
            </h2>
            <p className="mt-1 text-text-2">{passed ? "It must also close a trade and not lose money. Nothing is sent anywhere." : "Not validated, so this run will not count towards going live."}</p>
          </div>
          <Using program={program} policy={passed ? ready.validation?.policy ?? program.guardrails : props.policy ?? program.guardrails} />
          <div className="flex flex-wrap gap-2">
            {passed ? null : (
              <Button kind="primary" size="large" icon={ShieldCheck} onClick={props.back}>
                Validate first
              </Button>
            )}
            <Button kind={passed ? "primary" : "secondary"} size="large" icon={Play} busy={launch.busy} onClick={() => start(go)}>
              Start on paper
            </Button>
            {boxes.map((c) => (
              <Button key={c.id} kind="ghost" size="large" disabled={launch.busy} onClick={() => start({ mode: "sandbox", connection: c.id })}>
                Start on {c.label}
              </Button>
            ))}
          </div>
          <Problem error={launch.error} />
        </section>
      )}
    </div>
  );
}

function LiveStep(props: { spec: Spec; ready: Readiness | null; save: ReturnType<typeof useSavedPlaybook>["save"]; go: (s: Step) => void }): ReactNode {
  const { ready } = props;
  const connections = useConnections("all");
  const launch = useLaunch(props.save);
  const [where, setWhere] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const tier = ready?.validation?.program ?? null;
  const mine = connections.state === "ready" ? connections.data.connections.filter((c) => c.mode === "live" && c.tier === tier) : [];
  const account = mine.find((c) => c.id === where) ?? mine[0] ?? null;
  const validated = ready?.validation?.result.passed === true;
  const checks: { label: string; ok: boolean; fix: ReactNode }[] = [
    { label: "Validated on unseen data", ok: validated, fix: <Button onClick={() => props.go("validate")}>Validate</Button> },
    { label: "Passed 12 hours on paper", ok: ready?.paper?.passed === true, fix: validated ? <Button onClick={() => props.go("paper")}>Open paper</Button> : null },
    { label: "Challenge account connected", ok: account !== null, fix: <Button href="/app/venues">Connect one</Button> },
  ];
  const open = checks.every((c) => c.ok);
  return (
    <div className="grid max-w-2xl gap-7">
      <ul className="checks">
        {checks.map((c) => (
          <li key={c.label} data-ok={c.ok ? "" : undefined}>
            <i aria-hidden>{c.ok ? <Check size={13} strokeWidth={3} /> : null}</i>
            <span>
              {c.label}
              <span className="sr-only">{c.ok ? ", done" : ", not yet"}</span>
            </span>
            {c.ok ? null : c.fix}
          </li>
        ))}
      </ul>
      {!open || account === null ? null : (
        <section className="panel grid gap-5" aria-labelledby="live-h">
          <div>
            <h2 id="live-h" className="display text-[22px] leading-7">
              Trade {account.label}
            </h2>
            <p className="mt-1 text-text-2">Orders are real, on a challenge you paid for. Guardrails stop at your limits, but a fast market can fill past a stop.</p>
          </div>
          {mine.length < 2 ? null : (
            <label className="block">
              <span className="mb-1 block text-[13px] text-text-2">Account</span>
              <select className="field" value={account.id} onChange={(e) => setWhere(e.target.value)}>
                {mine.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block max-w-xs">
            <span className="mb-1 block text-[13px] text-text-2">
              Type <b className="text-text">TRADE LIVE</b>
            </span>
            <input className="field" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          <div>
            <Button kind="primary" size="large" icon={Play} busy={launch.busy} disabled={confirm !== "TRADE LIVE" || ready?.tradable !== true} onClick={() => void launch.run(props.spec, { mode: "live", connection: account.id, program: account.tier, confirm })}>
              Start live
            </Button>
          </div>
          <Problem error={launch.error} />
        </section>
      )}
    </div>
  );
}

interface NumProps {
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

function Num(props: NumProps & { value: number; change: (v: number) => void }): ReactNode {
  return <NumField {...props} required change={(v) => (v === undefined ? undefined : props.change(v))} />;
}

/** `value` undefined is an empty box: the playbook does not use that limit. */
function NumField(props: NumProps & { value: number | undefined; required: boolean; change: (v: number | undefined) => void }): ReactNode {
  const id = useId();
  const [text, setText] = useState(props.value === undefined ? "" : String(props.value));
  return (
    <label htmlFor={id} className="block min-w-0">
      <span className="mb-1 block text-[12px] text-text-2">
        {props.label}
        {props.unit === undefined ? "" : ` (${props.unit})`}
      </span>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        required={props.required}
        placeholder={props.required ? undefined : "None"}
        className="field num"
        min={props.min}
        max={props.max}
        step={props.step}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value === "") props.change(undefined);
          else if (Number.isFinite(e.target.valueAsNumber)) props.change(e.target.valueAsNumber);
        }}
      />
    </label>
  );
}

function Rules(props: { spec: Spec; change: (s: Spec) => void }): ReactNode {
  const { spec, change } = props;
  const markets = useMarkets("all");
  const { mode, rules } = rulesOf(spec.entry);
  const setRules = (next: Rule[], m = mode): void => change({ ...spec, entry: m === "all" ? { all: next } : { any: next } });
  const symbols = markets.state === "ready" ? markets.data.filter((m) => m.tradable).map((m) => m.symbol) : [];
  const options = symbols.includes(spec.symbol) ? symbols : [spec.symbol, ...symbols];
  return (
    <>
      <div>
        <label htmlFor="pb-name" className="mb-1 block text-[12px] text-text-2">
          Name
        </label>
        <input id="pb-name" className="field text-[15px] font-medium" required maxLength={80} value={spec.name} onChange={(e) => change({ ...spec, name: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <label className="block min-w-0">
          <span className="mb-1 block text-[12px] text-text-2">Market</span>
          <select className="field" value={spec.symbol} onChange={(e) => change({ ...spec, symbol: e.target.value })}>
            {options.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-[12px] text-text-2">Bars</span>
          <select className="field" value={spec.timeframe} onChange={(e) => change({ ...spec, timeframe: e.target.value })}>
            {TIMEFRAMES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-[12px] text-text-2">Side</span>
          <select className="field" value={spec.side} onChange={(e) => change({ ...spec, side: e.target.value === "short" ? "short" : "long" })}>
            <option value="long">Buy</option>
            <option value="short">Sell short</option>
          </select>
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-2 flex w-full items-center gap-2 text-[14px] font-semibold">
          Get in when
          <select aria-label="How rules combine" className="field !h-7 !w-auto text-[13px]" value={mode} onChange={(e) => setRules(rules, e.target.value === "any" ? "any" : "all")}>
            <option value="all">all of these</option>
            <option value="any">any of these</option>
          </select>
        </legend>
        {rules.map((r, i) => (
          <RuleRow
            key={`${String(i)}-${String(rules.length)}`}
            rule={r}
            change={(n) => setRules(rules.map((x, j) => (j === i ? n : x)))}
            remove={rules.length === 1 ? null : () => setRules(rules.filter((_, j) => j !== i))}
          />
        ))}
        {rules.length >= 8 ? null : (
          <Button kind="ghost" icon={Plus} onClick={() => setRules([...rules, { metric: "rsi", op: "<", value: 40, bars: 14 }])}>
            Add a rule
          </Button>
        )}
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-[14px] font-semibold">Get out at</legend>
        <div className="grid grid-cols-3 gap-2">
          <Num label="Stop" unit="%" min={0.1} max={20} step={0.1} value={spec.exit.stop_loss_pct} change={(v) => change({ ...spec, exit: { ...spec.exit, stop_loss_pct: v } })} />
          <NumField label="Profit" unit="%" required={false} min={0.1} max={100} step={0.1} value={spec.exit.take_profit_pct} change={(v) => change({ ...spec, exit: { ...spec.exit, take_profit_pct: v } })} />
          <NumField label="Time" unit="bars" required={false} min={1} max={1000} step={1} value={spec.exit.max_hold_bars} change={(v) => change({ ...spec, exit: { ...spec.exit, max_hold_bars: v } })} />
        </div>
      </fieldset>

      <details>
        <summary className="cursor-pointer text-text-2 hover:text-text">Position size and rest between trades</summary>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Num label="Per trade" unit="%" min={0.05} max={2} step={0.05} value={spec.risk.risk_per_trade_pct} change={(v) => change({ ...spec, risk: { ...spec.risk, risk_per_trade_pct: v } })} />
          <Num label="Leverage" unit="x" min={0.1} max={25} step={0.1} value={spec.risk.max_leverage} change={(v) => change({ ...spec, risk: { ...spec.risk, max_leverage: v } })} />
          <Num label="Rest" unit="bars" min={0} max={500} step={1} value={spec.risk.cooldown_bars} change={(v) => change({ ...spec, risk: { ...spec.risk, cooldown_bars: v } })} />
        </div>
      </details>
    </>
  );
}

function RuleRow(props: { rule: Rule; change: (r: Rule) => void; remove: (() => void) | null }): ReactNode {
  const { rule, change } = props;
  const metric = METRICS.find((m) => m.value === rule.metric);
  return (
    <div className="rounded-[10px] border border-border bg-bg p-2">
      <div className="flex items-center gap-1">
        <select
          aria-label="Measure"
          className="field"
          value={rule.metric}
          onChange={(e) => {
            const next = METRICS.find((m) => m.value === e.target.value);
            if (next !== undefined) change(next.bars ? { ...rule, metric: next.value, bars: rule.bars ?? 14 } : { metric: next.value, op: rule.op, value: rule.value });
          }}
        >
          {METRICS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        {props.remove === null ? null : <IconButton icon={Trash2} label="Remove this rule" onClick={props.remove} />}
      </div>
      <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 items-end gap-2">
        <label className="block min-w-0">
          <span className="mb-1 block text-[12px] text-text-2">Test</span>
          <select
            className="field"
            value={rule.op}
            onChange={(e) => {
              const op = OPS.find((o) => o.value === e.target.value);
              if (op !== undefined) change({ ...rule, op: op.value });
            }}
          >
            {OPS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <Num label="Value" {...(metric === undefined || metric.unit === "" ? {} : { unit: metric.unit })} min={-1e9} max={1e9} step={0.01} value={rule.value} change={(v) => change({ ...rule, value: v })} />
        {metric?.bars === true ? <Num key={rule.metric} label="Look back" unit="bars" min={2} max={200} step={1} value={rule.bars ?? 14} change={(v) => change({ ...rule, bars: v })} /> : null}
      </div>
      <p className="mt-1.5 text-[12px] text-text-2">{metric?.hint}</p>
    </div>
  );
}

function Tested(props: { backtest: Backtest }): ReactNode {
  const { symbol, timeframe, result } = props.backtest;
  const marks = useMemo(() => marksOf(result.recent_trades), [result]);
  return (
    <BacktestView backtest={props.backtest}>
      <PricePanel title={`${symbol}, where it traded`} symbol={symbol} timeframe={timeframe} from={result.from} to={result.to} marks={marks} />
    </BacktestView>
  );
}

/** The same rules on every account size; picking one moves the test there. */
function Tiers(props: { match: Match; shown: string; pick: (id: string) => void }): ReactNode {
  const { match } = props;
  return (
    <section aria-labelledby="tier-h">
      <h2 id="tier-h" className="section-h">
        On each account
      </h2>
      <ul className="divide-y divide-border border-y border-border">
        {match.tiers.map((t) => (
          <li key={t.program.id}>
            <button type="button" aria-pressed={t.program.id === props.shown} onClick={() => props.pick(t.program.id)} className={cx("grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-2 py-3 text-left hover:bg-surface sm:grid-cols-[1.3fr_0.7fr_1.3fr_auto]", t.program.id === props.shown && "bg-surface")}>
              <span className="font-medium">
                {t.program.name} <span className="font-normal text-text-2 num">{money(t.program.account_size)}</span>
                {match.suggested === t.program.id ? (
                  <span className="ml-2">
                    <Badge tone="accent">{t.result.verdict === "passed" ? "Best fit" : "Closest fit"}</Badge>
                  </span>
                ) : null}
              </span>
              <span className="text-right text-text-2 num sm:text-left">{money(t.program.fee)} fee</span>
              <span className={t.result.verdict === "breached" ? "text-loss" : "text-text-2"}>{VERDICT[t.result.verdict].label}</span>
              <Signed value={t.result.net_pnl} text={money(t.result.net_pnl.replace("-", ""))} className="text-right" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
