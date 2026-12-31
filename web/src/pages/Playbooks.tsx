import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bot, Check, FlaskConical, Layers, LayoutGrid, Lock, PenLine, Play, Plus, Save, ShieldCheck, Zap } from "lucide-react";
import type { Guardrails, Match, Playbook, Program, Readiness, Stage } from "../api/schemas.js";
import { money, VERDICT } from "../components/backtest.js";
import { Facts, Meter, PageHead, Problem, Segmented } from "../components/controls.js";
import { GuardrailSliders } from "../components/guardrails.js";
import { StepTabs } from "../components/path.js";
import { TestResult } from "./TestResult.js";
import { PumpRow, StrategyRow } from "./Desk.js";
import { hunting } from "../components/hunt.js";
import { VenueSwitch } from "../components/venue.js";
import { firstProgram, strategyPath, venueIn, type Traded } from "../domain/venue.js";
import { ProofView } from "../components/proof.js";
import { Link } from "../components/shell.js";
import { Starter } from "./Starters.js";
import { HistoryPanel } from "./History.js";
import { AskAgent } from "../components/agent.js";
import { TokenLogo } from "../components/ui/TokenLogo.js";
import { BuildStep } from "./Build.js";
import { firstSetup, Optimise, type Setup } from "../components/optimise.js";
import { ALL, dateText, LAST, periodProblem, type Period } from "../domain/period.js";
import { SweepView } from "../components/sweep.js";
import { Badge, Button, cx, Failure, Loading, Signed } from "../components/ui.js";
import { Working } from "../components/working.js";
import { controlsFor, fit, same } from "../domain/guardrails.js";
import { bodyOf, fitParams, TIMEFRAMES, valueOf, withPlace, withTimeframe, withUniverse, withValues, type Draft } from "../domain/strategy-file.js";
import { hoursOf, isStep, lockedWords, passed, share, STEPS, timeLeft, type Step } from "../domain/steps.js";
import type { Test } from "../domain/sweep.js";
import { navigate, proofKey, replaceUrl, useCheck, useLaunch, useMap, useOptimise, useProve, useSavedPlaybook, useSaveStrategy, useSweep, useValidate, type Launch } from "../hooks/actions.js";
import { drafts } from "../platform/drafts.js";
import { usePolling } from "../hooks/data.js";
import { useConnections, useDeployments, useHunts, useLanguage, useMarkets, usePlaybook, usePlaybooks, usePrograms, useReadiness, useStrategies } from "../hooks/queries.js";

// Strategies: the list with each one's next step, and one strategy as five steps in order:
// build, test, validate, paper, live. ("Playbook" is the same thing's name in the API.)

export function PlaybooksPage(): ReactNode {
  const list = usePlaybooks("all");
  const runs = useDeployments("all");
  const hunts = useHunts("all");
  const pools = useStrategies("all");
  usePolling(hunts, hunts.state === "ready" && hunts.data.some(hunting), 15_000);
  const rows = [
    ...(list.state === "ready" ? list.data.map((p) => ({ id: p.id, at: p.created_at, node: <StrategyRow p={p} runs={runs.state === "ready" ? runs.data : []} /> })) : []),
    ...(pools.state === "ready" ? pools.data.map((s, i) => ({ id: s.id, at: -i, node: <PoolStrategyRow id={s.id} version={s.version} name={s.name} /> })) : []),
    ...(hunts.state === "ready" ? hunts.data.map((h) => ({ id: h.id, at: h.created_at, node: <PumpRow h={h} /> })) : []),
  ].sort((a, b) => b.at - a.at);
  return (
    <div className="screen">
      <PageHead
        title="Strategies"
        actions={
          <>
            <Button kind="ghost" icon={Layers} href="/app/baskets">
              Baskets
            </Button>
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
      <AskAgent title={rows.length === 0 ? "Have your agent build one" : "Ask your agent for the next one"} />
      <section aria-labelledby="own-h">
        <h2 id="own-h" className="section-h">
          Or change an example yourself
        </h2>
        <div className="grid gap-x-10 gap-y-2 md:grid-cols-2">
          <Starter at="garuda" />
          <Starter at="pumpfun" />
        </div>
      </section>
    </div>
  );
}

/** A strategy written for recorded Solana pools: played in scenarios, never traded. */
function PoolStrategyRow(props: { id: string; version: number; name: string }): ReactNode {
  return (
    <Link to={`/app/strategies?open=${encodeURIComponent(`${props.id}@${String(props.version)}`)}`} className="strategy-row">
      <span className="flex min-w-0 items-center gap-4">
        <TokenLogo symbol="SOL" size={28} />
        <span className="min-w-0">
          <span className="block truncate text-lead font-medium">{props.name}</span>
          <span className="block text-text-2">Recorded pools</span>
        </span>
      </span>
      <span className="text-text-2">For scenarios only</span>
      <span className="flex items-center justify-end gap-1.5 font-medium">See its rules</span>
    </Link>
  );
}

const stepIn = (search: string): Step => {
  const v = new URLSearchParams(search).get("step");
  return isStep(v) ? v : "build";
};

export function NewPlaybookPage(props: { search: string }): ReactNode {
  const lang = useLanguage("all");
  const from = new URLSearchParams(props.search).get("from");
  const asked = new URLSearchParams(props.search).get("market");
  const market = asked !== null && /^[A-Z0-9]{1,20}$/.test(asked) ? asked : null;
  if (lang.state === "loading") return <Loading label="Loading the editor" rows={8} />;
  if (lang.state === "error") return <Failure what="The editor" error={lang.error} retry={lang.retry} />;
  // A rule drafted from circled bars: in the editor, and not saved until the person does.
  const drafted = from === "setup" ? drafts.get() : null;
  if (drafted !== null) return <Builder key="setup" title="From your chart" initial={{ source: drafted, params: {} }} saved={null} older={false} at="garuda" tier={firstProgram("garuda")} step="build" stage="test" />;
  const first = lang.data.examples.find((e) => e.id === from) ?? lang.data.examples[0];
  return first === undefined ? null : <Builder key={first.id} title={first.title} initial={{ source: market === null ? first.source : withUniverse(first.source, [market]), params: {} }} saved={null} older={false} at={venueIn(props.search)} tier={firstProgram(venueIn(props.search))} step="build" stage="test" />;
}

/** A saved version as a draft: markets passed to it are written into its text. */
const draftOf = (p: Playbook): Draft => {
  const own = p.file === null ? p.params : fitParams(p.params, p.file);
  return { source: withUniverse(p.source, p.universe), params: own };
};

export function PlaybookPage(props: { id: string; search: string }): ReactNode {
  const p = usePlaybook(props.id);
  if (p.state === "loading") return <Loading label="Loading the strategy" />;
  if (p.state === "error") return <Failure what="This strategy" error={p.error} retry={p.retry} />;
  const ref = `${p.data.id}@${String(p.data.version)}`;
  return <Builder key={ref} title={p.data.name} initial={draftOf(p.data)} saved={ref} older={p.data.older} at={p.data.validated_on === "phoenix" ? "phoenix" : "garuda"} tier={p.data.validated_on} step={stepIn(props.search)} stage={p.data.stage} past={props.id.includes("@")} reload={p.refresh} />;
}

/** Says when a newer version was saved, as an agent working on it does. What is being edited here is left alone. */
function Newer(props: { id: string; version: number; open: () => void }): ReactNode {
  const list = usePlaybooks("all");
  usePolling(list, true, 10_000);
  const row = list.state === "ready" ? list.data.find((x) => x.id === props.id) : undefined;
  if (row === undefined || row.version <= props.version) return null;
  return (
    <p role="status" className="panel flex flex-wrap items-center gap-3">
        <span className="mr-auto">Version {row.version} was just saved, by your agent or in another tab.</span>
        <Button kind="secondary" onClick={props.open}>
          Open version {row.version}
        </Button>
    </p>
  );
}

function Builder(props: { title: string; initial: Draft; saved: string | null; older: boolean; at: Traded; tier: string | null; step: Step; stage: Stage; past?: boolean; reload?: () => void }): ReactNode {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(props.initial);
  const [over, setOver] = useState<readonly string[]>([]);
  const [tier, setTier] = useState(props.tier ?? "squire");
  // Null: the account's own default guardrails.
  const [policy, setPolicy] = useState<Guardrails | null>(null);
  const [period, setPeriod] = useState<Period>(ALL);
  const [step, setStep] = useState<Step>(props.step);
  const check = useCheck(draft);
  const good = check.good;
  const body = bodyOf(draft);
  const bodyKey = JSON.stringify(body);
  // Editing the file can take away a variable, or move its bounds: values it has no place for go.
  const file = good?.file ?? null;
  useEffect(() => {
    if (file !== null) setDraft((d) => (sameValues(d.params, fitParams(d.params, file)) ? d : { ...d, params: fitParams(d.params, file) }));
  }, [file]);
  const programs = usePrograms("all");
  const saved = useSavedPlaybook(props.saved === null ? null : { ref: props.saved, key: JSON.stringify(bodyOf(props.initial)) });
  const prove = useProve(saved.save);
  const keep = useSaveStrategy(saved.save);
  const ref = saved.key === bodyKey ? saved.ref : null;
  const readiness = useReadiness(ref === null ? null : `${ref} ${tier}`);
  const ready = ref !== null && readiness.state === "ready" ? readiness.data : null;
  // The server keeps the stage; what is typed here and not saved is a new version, still at test.
  const stage: Stage = ref === null ? "test" : (ready?.stage ?? (ref === props.saved ? props.stage : "test"));
  usePolling(readiness, step === "paper" || stage === "validating", 15_000);
  const reload = readiness.state === "ready" ? readiness.refresh : null;
  // Validating saves first, which is when readiness begins to load: by the time it ends, the
  // function to reload it is a newer one than when the button was pressed.
  const latest = useRef(reload);
  latest.current = reload;
  const validate = useValidate(
    saved.save,
    useCallback(() => latest.current?.(), []),
  );
  const fresh = prove.proof !== null && prove.proof.key === proofKey(body, policy, period) && prove.proof.backtest.program.id === tier;
  const locked = ref !== null && (stage !== "test" || validate.busy);
  const map = useMap(prove.proof === null || prove.busy || locked ? null : `${prove.proof.key} ${prove.proof.backtest.program.id}`, fresh && !locked ? body : null, tier, policy, period, over);
  const profitable = fresh && prove.proof?.backtest.result.net_pnl.startsWith("-") === false && prove.proof.backtest.result.trades > 0;
  const go = (s: Step): void => {
    setStep(s);
    replaceUrl(s);
  };
  const test = (d = draft, t = tier, p = policy): void => {
    go("test");
    void prove.run(bodyOf(d), t, p, period);
  };
  const all = programs.state === "ready" ? programs.data.programs : [];
  const program = all.find((p) => p.id === tier) ?? null;
  const move = (next: string): void => {
    const p = all.find((x) => x.id === next);
    const kept = policy === null || p === undefined ? null : fit(policy, p);
    setTier(next);
    setPolicy(kept);
    if (prove.proof !== null) test(draft, next, kept);
  };
  /** Takes a tested version's values, and its market and bars when it was tested on others. */
  const use = (t: Test, elsewhere: boolean): void => {
    adopt(withPlace(elsewhere ? { ...draft, source: withTimeframe(withUniverse(draft.source, [t.symbol]), t.timeframe) } : draft, t.axes, t));
  };
  const adopt = (next: Draft): void => {
    const d = file === null ? next : { ...next, params: fitParams(next.params, file) };
    setDraft(d);
    test(d);
  };
  const past = passed(stage);
  const done = STEPS.filter((s) => (s === "build" && ref !== null) || (s === "test" && (profitable || stage !== "test")) || (s === "validate" && past) || (s === "paper" && ready?.paper?.passed === true) || (s === "live" && stage === "live"));
  const broken = check.at?.valid === false;

  // The version this page last loaded or saved itself: anything above it came from somewhere else.
  const own = /^(play_[a-z0-9]+)@(\d+)$/.exec(saved.ref ?? "");
  return (
    <div className="screen !gap-6">
      {own === null || (props.past === true && saved.ref === props.saved) ? null : <Newer id={own[1] ?? ""} version={Number(own[2])} open={props.reload ?? (() => navigate(strategyPath(own[1] ?? "")))} />}
      {props.saved === null && saved.ref === null && step === "build" ? <VenueSwitch at={props.at} /> : null}
      <PageHead
        title={good?.name ?? props.title}
        actions={
          <>
            {ref === null ? null : (
              <Button kind="ghost" icon={Zap} href={`/app/scenarios?strategy=${encodeURIComponent(ref)}`}>
                Play a scenario
              </Button>
            )}
            <Button kind="ghost" icon={ref === null ? Save : Check} busy={keep.busy} disabled={ref !== null || broken} onClick={() => void keep.run(body)}>
              {ref === null ? "Save" : `Version ${own?.[2] ?? ""} saved`}
            </Button>
          </>
        }
      >
        {file?.about ?? ""}
        {props.older && ref !== null ? <span className="mt-1 block text-note">Made with the old rules. This file trades the same way; saving a change keeps it as a file.</span> : null}
        <Problem error={keep.error} />
      </PageHead>
      {locked && (step === "build" || step === "test") ? (
        <div className="lock-note">
          <Lock aria-hidden size={18} />
          <p className="mr-auto">
            <b>Version {own?.[2]} is locked.</b> {lockedWords(validate.busy ? "validating" : stage)}
          </p>
          {step === "build" ? null : (
            <Button kind="secondary" icon={PenLine} onClick={() => go("build")}>
              Make a new version
            </Button>
          )}
        </div>
      ) : null}
      <StepTabs id={id} value={step} done={done} change={go} />
      <div role="tabpanel" key={step} className="tab-page" id={`${id}-panel`} aria-labelledby={`${id}-${step}`}>
        {step === "build" ? (
          <BuildStep
            draft={draft}
            check={check}
            busy={prove.busy}
            locked={locked}
            change={setDraft}
            test={() => test()}
            guards={
              locked ? null : <>
                <Guards programs={all} program={program} policy={policy} move={move} change={setPolicy} />
                {programs.state === "error" ? <Failure what="The accounts" error={programs.error} retry={programs.retry} /> : null}
              </>
            }
          />
        ) : null}
        {step === "test" && !locked ? <TestStep draft={draft} check={check} tier={tier} policy={policy} prove={prove} map={map} over={over} setOver={setOver} fresh={fresh} test={() => test()} move={move} next={() => go("validate")} use={use} adopt={adopt} change={setDraft} period={period} setPeriod={setPeriod} /> : null}
        {step !== "test" || own === null ? null : (
          <div className={locked ? undefined : "mt-12"}>
            <HistoryPanel id={own[1] ?? ""} version={Number(own[2])} stamp={`${saved.ref ?? ""} ${prove.proof?.key ?? ""} ${prove.proof?.backtest.program.id ?? ""}`} />
          </div>
        )}
        {step === "validate" ? <ValidateStep stage={stage} ready={ready} program={broken ? null : program} busy={validate.busy} run={() => void validate.run(body, tier, policy)} change={() => go("build")} next={() => go("paper")} error={<Problem error={validate.error} />} /> : null}
        {step === "paper" ? <PaperStep spec={body} stage={stage} ready={ready} program={all.find((p) => p.id === ready?.program) ?? program} save={saved.save} back={() => go("validate")} next={() => go("live")} /> : null}
        {step === "live" ? <LiveStep spec={body} stage={stage} ready={ready} save={saved.save} go={go} /> : null}
      </div>
    </div>
  );
}
const sameValues = (a: Draft["params"], b: Draft["params"]): boolean => JSON.stringify(bodyOf({ source: "", params: a })) === JSON.stringify(bodyOf({ source: "", params: b }));

/** Which account's limits to trade under, and how far inside them to stay. */
function Guards(props: { programs: readonly Program[]; program: Program | null; policy: Guardrails | null; move: (id: string) => void; change: (g: Guardrails | null) => void }): ReactNode {
  const { program, policy } = props;
  if (program === null) return <Loading label="Loading guardrails" rows={4} />;
  const value = policy ?? program.guardrails;
  return (
    <section aria-labelledby="grd-h" className="panel">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="grd-h" className="text-large font-semibold">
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

function TestStep(props: { draft: Draft; check: ReturnType<typeof useCheck>; tier: string; policy: Guardrails | null; prove: ReturnType<typeof useProve>; map: ReturnType<typeof useMap>; over: readonly string[]; setOver: (v: readonly string[]) => void; fresh: boolean; test: () => void; move: (id: string) => void; next: () => void; use: (t: Test, elsewhere: boolean) => void; adopt: (d: Draft) => void; change: (d: Draft) => void; period: Period; setPeriod: (p: Period) => void }): ReactNode {
  const { prove, fresh } = props;
  const good = props.check.good;
  const numbers = (good?.file?.params ?? []).filter((p) => p.min !== null).map((p) => ({ name: p.name, label: p.label }));
  const [view, setView] = useState<"one" | "tweak" | "many">("one");
  // Kept here, so that testing a version it found does not lose the rest.
  const optimise = useOptimise();
  const [setup, setSetup] = useState<Setup | null>(null);
  const params = (good?.file?.params ?? []).filter((p) => p.min !== null);
  // Only variables the file still has.
  const kept = (setup?.over ?? []).filter((o) => params.some((p) => p.name === o.name));
  const asked = setup === null || kept.length === 0 ? firstSetup(params) : { ...setup, over: kept };
  const varied = new Set(asked.over.map((o) => o.name));
  const others = { source: props.draft.source, params: Object.fromEntries(Object.entries(props.draft.params).filter(([n]) => !varied.has(n))) };
  // Taking a version it found changes only what it varied, so the rest of it still stands.
  const optimiseKey = proofKey(bodyOf(others), props.policy, props.period) + props.tier + JSON.stringify(asked);
  const wrong = good === null ? null : periodProblem(props.period, good.timeframe);
  const broken = props.check.at?.valid === false;
  const settings = good === null ? null : <Bars timeframe={good.timeframe} period={props.period} problem={wrong} setTimeframe={(t) => props.change({ ...props.draft, source: withTimeframe(props.draft.source, t) })} setPeriod={props.setPeriod} />;
  if (prove.busy)
    return (
      <Working
        title={good === null ? "Testing" : `Testing ${good.universe.join(", ")} on ${good.timeframe} bars`}
        steps={[
          { label: "Every account size", state: prove.phase === "tiers" ? "now" : "done" },
          { label: "Full run with your guardrails", state: prove.phase === "full" ? "now" : "next" },
        ]}
      />
    );
  if (prove.proof === null)
    return (
      <div className="grid justify-items-start gap-4 py-8">
        <p className="display text-big leading-7">Run it over up to 3,000 past bars, fees included.</p>
        {settings}
        <Button kind="primary" size="large" icon={FlaskConical} disabled={wrong !== null} onClick={props.test}>
          Run the backtest
        </Button>
        <Problem error={prove.error} />
      </div>
    );
  return (
    <div className="grid gap-7">
      {settings}
      <Segmented label="View" value={view} options={[{ value: "one", label: "This version" }, { value: "tweak", label: "Optimise" }, { value: "many", label: "By market" }]} change={setView} />
      <Problem error={prove.error} />
      {fresh ? null : (
        <div className="need">
          <span>You changed something. These results are from before.</span>
          <Button kind="primary" disabled={wrong !== null} onClick={props.test}>
            Test again
          </Button>
        </div>
      )}
      <div hidden={view !== "one"} className={cx("space-y-10", !fresh && "opacity-60")}>
        <TestResult backtest={prove.proof.backtest} map={props.map} numbers={numbers} setOver={props.setOver} use={(t) => props.use(t, false)} />
        <Tiers match={prove.proof.match} shown={props.tier} pick={props.move} />
      </div>
      <div hidden={view !== "tweak"}>
        <Optimise
          numbers={params}
          now={Object.fromEntries(params.map((p) => [p.name, valueOf(props.draft, p)]))}
          setup={asked}
          change={setSetup}
          run={optimise.optimised}
          busy={optimise.busy}
          error={optimise.error}
          old={optimise.optimised !== null && optimise.optimised.key !== optimiseKey}
          blocked={wrong !== null || broken || !props.check.fresh}
          start={() => void optimise.run(optimiseKey, bodyOf(props.draft), props.tier, props.policy, props.period, asked)}
          stop={optimise.stop}
          use={(values) => {
            setView("one");
            props.adopt(withValues(props.draft, values));
          }}
        />
      </div>
      <div hidden={view !== "many"}>
        {good === null ? null : <Compare body={bodyOf(props.draft)} universe={good.universe} timeframe={good.timeframe} over={props.over} tier={props.tier} policy={props.policy} period={props.period} use={(t) => {
          setView("one");
          props.use(t, true);
        }} />}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-6">
        <Button kind="primary" size="large" icon={ShieldCheck} disabled={!fresh} onClick={props.next}>
          Next: validate
        </Button>
      </div>
    </div>
  );
}

/** Which bars it is tested on: how long each is, and from when to when. */
function Bars(props: { timeframe: string; period: Period; problem: string | null; setTimeframe: (t: string) => void; setPeriod: (p: Period) => void }): ReactNode {
  const { period } = props;
  const value = period.kind === "last" ? String(period.bars) : period.kind;
  const pick = (v: string): void => {
    const now = Date.now();
    props.setPeriod(v === "all" ? ALL : v === "dates" ? { kind: "dates", from: dateText(now - 180 * 86_400_000), to: dateText(now) } : { kind: "last", bars: Number(v) });
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Bars" className="field !w-auto" value={props.timeframe} onChange={(e) => props.setTimeframe(e.target.value)}>
          {TIMEFRAMES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label} bars
            </option>
          ))}
        </select>
        <select aria-label="Period" className="field !w-auto" value={value} onChange={(e) => pick(e.target.value)}>
          <option value="all">All of them</option>
          {LAST.map((n) => (
            <option key={n} value={n}>
              Last {n.toLocaleString("en-US")}
            </option>
          ))}
          <option value="dates">Choose dates</option>
        </select>
        {period.kind !== "dates" ? null : (
          <span className="flex flex-wrap items-center gap-2">
            <input type="date" aria-label="From" className="field num !w-auto" value={period.from} max={period.to} onChange={(e) => props.setPeriod({ ...period, from: e.target.value })} />
            <span className="text-text-2">to</span>
            <input type="date" aria-label="To" className="field num !w-auto" value={period.to} min={period.from} onChange={(e) => props.setPeriod({ ...period, to: e.target.value })} />
          </span>
        )}
      </div>
      {props.problem === null ? null : (
        <p role="alert" className="text-warn">
          {props.problem}
        </p>
      )}
    </div>
  );
}

const POPULAR = ["BTC", "ETH", "SOL"];
/** The same file on one market at a time, with nine pairs of values each. */
function Compare(props: { body: unknown; universe: readonly string[]; timeframe: string; over: readonly string[]; tier: string; policy: Guardrails | null; period: Period; use: (t: Test) => void }): ReactNode {
  const { body, universe, timeframe } = props;
  const markets = useMarkets("all");
  const tradable = markets.state === "ready" ? markets.data.filter((m) => m.tradable).map((m) => m.symbol) : [];
  const offered = [...new Set([...universe, ...POPULAR.filter((s) => tradable.includes(s))])].slice(0, 6);
  const [symbols, setSymbols] = useState<readonly string[]>(universe.slice(0, 4));
  const [frames, setFrames] = useState<readonly string[]>([timeframe]);
  const sweep = useSweep();
  const plan = symbols.flatMap((symbol) => frames.map((f) => ({ symbol, timeframe: f })));
  const flip = (list: readonly string[], v: string, most: number): readonly string[] => (list.includes(v) ? (list.length === 1 ? list : list.filter((x) => x !== v)) : [...list, v].slice(-most));
  const key = proofKey(body, props.policy, props.period) + props.tier + props.over.join(" ");
  const run = sweep.sweep;
  const old = run !== null && run.key !== key;
  const chips = (label: string, all: readonly string[], on: readonly string[], set: (v: string) => void): ReactNode => (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {all.map((v) => (
        <button key={v} type="button" aria-pressed={on.includes(v)} disabled={sweep.busy} onClick={() => set(v)} className="chip">
          {label === "Markets" ? <TokenLogo symbol={v} size={18} /> : null}
          {v}
        </button>
      ))}
    </div>
  );
  return (
    <section aria-label="Compare versions">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-3">
          <p className="text-text-2">Nine versions on each market by itself, to see which ones carry it.</p>
          {chips("Markets", offered, symbols, (v) => setSymbols(flip(symbols, v, 4)))}
          {chips("Bars", TIMEFRAMES.map((t) => t.value), frames, (v) => setFrames(flip(frames, v, 2)))}
        </div>
        <Button kind="secondary" icon={LayoutGrid} busy={sweep.busy} onClick={() => void sweep.run(key, body, props.tier, props.policy, props.over, plan.slice(0, 4), props.period)}>
          {sweep.busy ? `Testing ${run?.now ?? ""}` : `Run ${String(Math.min(4, plan.length) * 9)} backtests`}
        </Button>
      </div>
      {plan.length > 4 ? <p className="mt-2 text-note text-text-2">Four market and bar pairs at a time: {plan.slice(0, 4).map((p) => `${p.symbol} ${p.timeframe}`).join(", ")}.</p> : null}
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

function ValidateStep(props: { stage: Stage; ready: Readiness | null; program: Program | null; busy: boolean; run: () => void; change: () => void; next: () => void; error: ReactNode }): ReactNode {
  const v = props.ready?.validation ?? null;
  if (props.busy) return <Working title="Testing on data it has not seen" steps={[{ label: "Three rounds, then the sealed last fifth", state: "now" }]} />;
  if (v === null || props.stage === "validating")
    return (
      <div className="grid justify-items-start gap-4 py-8">
        <p className="display max-w-xl text-big leading-7">{props.stage === "validating" ? "This validation has not finished. If it was cut off, run it again." : "A backtest can flatter a file you tuned to it. This one plays it on data it never saw."}</p>
        {props.stage === "test" ? <p className="text-text-2">This locks the version. To change it after, you make a new one.</p> : null}
        <Button kind="primary" size="large" icon={ShieldCheck} disabled={props.program === null} onClick={props.run}>
          Validate on {props.program?.name ?? "this account"}
        </Button>
        {props.error}
      </div>
    );
  return (
    <div className="grid gap-6">
      <ProofView validation={v} />
      {props.error}
      <div className="flex flex-wrap gap-2">
        {passed(props.stage) ? (
          <Button kind="primary" size="large" onClick={props.next}>
            Next: 12 hours on paper
          </Button>
        ) : (
          <>
            <Button kind="primary" size="large" icon={PenLine} onClick={props.change}>
              Make a new version
            </Button>
            <Button kind="ghost" size="large" disabled={props.program === null} onClick={props.run}>
              Validate again
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** The guardrails a run will really use. */
function Using(props: { program: Program; policy: Guardrails }): ReactNode {
  return <Facts items={controlsFor(props.program).map((c) => ({ label: c.label, value: c.show(props.policy[c.key]) }))} />;
}

function PaperStep(props: { spec: unknown; stage: Stage; ready: Readiness | null; program: Program | null; save: ReturnType<typeof useSavedPlaybook>["save"]; back: () => void; next: () => void }): ReactNode {
  const { ready, program } = props;
  const launch = useLaunch(props.save);
  const connections = useConnections("all");
  const boxes = connections.state === "ready" ? connections.data.connections.filter((c) => c.mode === "sandbox") : [];
  const paper = ready?.paper ?? null;
  const running = paper?.runs.filter((r) => r.status === "active") ?? [];
  if (!passed(props.stage))
    return (
      <div className="grid justify-items-start gap-4 py-8">
        <p className="display max-w-xl text-big leading-7">Paper opens once this version passes validation.</p>
        <Button kind="primary" size="large" icon={ShieldCheck} onClick={props.back}>
          Validate it
        </Button>
      </div>
    );
  if (program === null || ready === null) return <Loading label="Loading" rows={3} />;
  const start = (how: Launch): void => void launch.run(props.spec, how);
  return (
    <div className="grid gap-7">
      {paper === null || paper.runs.length === 0 ? null : (
        <ul className="grid gap-3">
          {paper.runs.map((r) => (
            <li key={r.deployment}>
              <Link to={`/app/desk/${r.deployment}`} className="run-card">
                <span className="grid gap-3">
                  <Meter label="Paper time" live={r.status === "active"} done={r.passed} value={share(r.ran_ms, paper.needs_ms)} left={r.passed ? "Trial passed" : `${hoursOf(paper.needs_ms)} hours on paper`} right={timeLeft(r.ran_ms, paper.needs_ms)} />
                  <span className="text-note text-text-2">{r.passed ? "" : r.waiting_for.join(" ")}</span>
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
            <h2 id="pap-h" className="display text-sum leading-7">
              Run it for 12 hours on live prices
            </h2>
            <p className="mt-1 text-text-2">It must also close a trade and not lose money. Nothing is sent anywhere.</p>
          </div>
          <Using program={program} policy={ready.validation?.policy ?? program.guardrails} />
          <div className="flex flex-wrap gap-2">
            <Button kind="primary" size="large" icon={Play} busy={launch.busy} onClick={() => start({ mode: "paper" })}>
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

function LiveStep(props: { spec: unknown; stage: Stage; ready: Readiness | null; save: ReturnType<typeof useSavedPlaybook>["save"]; go: (s: Step) => void }): ReactNode {
  const { ready } = props;
  const connections = useConnections("all");
  const launch = useLaunch(props.save);
  const [where, setWhere] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const tier = ready?.validation?.program ?? null;
  if (tier === "phoenix") return <p className="panel max-w-2xl text-text-2">Phoenix is paper only for now. To trade this for real, validate it on a Garuda account under Test.</p>;
  const mine = connections.state === "ready" ? connections.data.connections.filter((c) => c.mode === "live" && c.tier === tier) : [];
  const account = mine.find((c) => c.id === where) ?? mine[0] ?? null;
  const validated = passed(props.stage);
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
            <h2 id="live-h" className="display text-sum leading-7">
              Trade {account.label}
            </h2>
            <p className="mt-1 text-text-2">Orders are real, on a challenge you paid for. Guardrails stop at your limits, but a fast market can fill past a stop.</p>
          </div>
          {mine.length < 2 ? null : (
            <label className="block">
              <span className="mb-1 block text-note text-text-2">Account</span>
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
            <span className="mb-1 block text-note text-text-2">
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

/** The same file on every account size; picking one moves the test there. */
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
