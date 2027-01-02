import { Component, StrictMode, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { Backtest, Basket, Board, Chart, Comparison, Deployment, DeploymentDetail, Hunt, HuntDetail, HuntPreview, Inspection, MarketAlert, Match, OptimisePart, PatternLook, Phases, Portfolio, Programs, SetupRead, Readiness, RecordCheck, ScenarioRun, StartedRun, StoppedRun, Sweep, Validation, VariablesSet } from "../api/schemas.js";
import { AlertRow, SureView } from "../components/alerts.js";
import { BacktestView, marksOf, money, VERDICT } from "../components/backtest.js";
import { BasketView } from "../components/basket.js";
import { BoardList } from "../components/board.js";
import { CheckOutcome } from "../components/check-outcome.js";
import { DeploymentFacts, deskMarks, levelsOf, ModeBadge, StatusBadge, PnlOf } from "../components/deployment.js";
import { Meter } from "../components/controls.js";
import { InspectionView } from "../components/inspection.js";
import { VersionCell } from "../components/optimise.js";
import { PhasesView, VariableSpace } from "../components/phases.js";
import { ScenarioView } from "../components/scenario-view.js";
import { ComparisonGrid } from "../components/scenario.js";
import { LevelChoice, RuleView } from "../components/setup.js";
import { SpaceView } from "../components/space.js";
import { Funnel, HuntBadges, HuntFacts, Sol, Trial } from "../components/hunt.js";
import PriceChart from "../components/price-chart.js";
import { KeptRules, ProgramTable } from "../components/programs.js";
import { ProofView } from "../components/proof.js";
import { LuckLine, SweepView } from "../components/sweep.js";
import { Badge, Button, Signed } from "../components/ui.js";
import { WaitingFor } from "../components/waiting.js";
import { Working } from "../components/working.js";
import { judge } from "../domain/optimise.js";
import { barMs, priceText } from "../domain/prices.js";
import { trialWords } from "../domain/hunt.js";
import { hoursOf, share, timeLeft } from "../domain/steps.js";
import { asksFor } from "./asks.js";
import { joinChat, type ToolResult } from "../platform/mcp-app.js";
import "./card.css";

// The card agent chats draw Cognis results with (SPEC.md "Cards in agent chat"). One page, one
// file, no network: everything it shows came with the tool result.

const Envelope = z.object({ kind: z.string(), home: z.string(), data: z.unknown(), prices: Chart.nullable().catch(null) });

function Prices(props: { title: string; chart: z.infer<typeof Chart> | null; marks?: ReturnType<typeof marksOf>; levels?: ReturnType<typeof levelsOf>; spots?: readonly number[]; spotName?: string; circled?: readonly number[] }): ReactNode {
  const { chart } = props;
  const first = chart?.candles[0];
  const last = chart?.candles.at(-1);
  if (chart === null || first === undefined || last === undefined) return null;
  return (
    <PriceChart
      title={props.title}
      bars={chart.candles}
      height={260}
      day={chart.levels}
      {...(props.circled === undefined ? {} : { circled: props.circled })}
      {...(props.marks === undefined ? {} : { marks: props.marks })}
      {...(props.levels === undefined ? {} : { levels: props.levels })}
      {...(props.spots === undefined ? {} : { spots: props.spots, spotName: props.spotName ?? "" })}
      source={`Garuda, ${chart.timeframe} bars`}
      summary={`${chart.symbol} went from ${priceText(first[1])} to ${priceText(last[4])}.`}
    />
  );
}

function BacktestCard(props: { b: Backtest; chart: z.infer<typeof Chart> | null }): ReactNode {
  // The chart is of one market: the one that traded most. Only its trades belong on it.
  const symbol = props.chart?.symbol ?? props.b.universe[0] ?? "";
  const marks = useMemo(() => marksOf(props.b.result.recent_trades.filter((t) => t.symbol === symbol)), [props.b, symbol]);
  return (
    <BacktestView backtest={props.b}>
      <Prices title={`${symbol}, where it traded`} chart={props.chart} marks={marks} />
    </BacktestView>
  );
}

function DeploymentCard(props: { d: DeploymentDetail; chart: z.infer<typeof Chart> | null }): ReactNode {
  const { d } = props;
  const marks = useMemo(() => deskMarks(d.orders), [d]);
  const levels = useMemo(() => levelsOf(d.position), [d]);
  return (
    <div className="space-y-6">
      <Title d={d} />
      <DeploymentFacts d={d} height={220} />
      {d.timeframe === null ? null : <WaitingFor markets={d.waiting} barMs={barMs(d.timeframe)} />}
      <Prices title={`${d.symbol} price`} chart={props.chart} marks={marks} levels={levels} />
    </div>
  );
}

function Title(props: { d: Deployment }): ReactNode {
  return (
    <div>
      <h2 className="display text-sum leading-7">{props.d.name}</h2>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-text-2">
        <ModeBadge mode={props.d.mode} />
        <StatusBadge status={props.d.status} />
        {props.d.symbol} · {props.d.program} limits
      </p>
      <p className="mt-2">{props.d.status_reason ?? props.d.last?.why ?? "Waiting for the first price."}</p>
    </div>
  );
}

function List(props: { rows: readonly { key: string; href?: string; left: ReactNode; right: ReactNode }[]; empty: string }): ReactNode {
  if (props.rows.length === 0) return <p>{props.empty}</p>;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {props.rows.map((r) => (
        <li key={r.key}>
          <a href={r.href} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
            <span>{r.left}</span>
            <span>{r.right}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Nine versions of an optimisation, and where each sits in the space of its variables. */
function OptimiseCard(props: { part: OptimisePart }): ReactNode {
  const { part } = props;
  const j = useMemo(() => judge([part]), [part]);
  const most = Math.max(50, ...j.versions.flatMap((v) => v.curve.map(Math.abs)));
  return (
    <div className="grid gap-6">
      <div>
        <h2 className="display text-sum leading-7">
          Part {part.part + 1} of {part.parts}
        </h2>
        <p className="mt-1 text-text-2">
          {j.versions.length} of {part.tests_planned} versions, {j.versions.length - j.quiet} of them look like noise.
        </p>
        <LuckLine tests={j.versions.filter((v) => v.noise.length === 0)} bar={j.bar} />
      </div>
      <SpaceView versions={j.versions} axes={part.axes} />
      <ul className="sweep">
        {j.versions.map((v) => (
          <li key={v.n}>
            <VersionCell v={v} most={most} axes={part.axes} now={v.own} use={null} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Head(props: { title: string; children?: ReactNode }): ReactNode {
  return (
    <div className="mb-5">
      <h2 className="display text-sum leading-7">{props.title}</h2>
      {props.children === undefined ? null : <p className="mt-1 text-text-2">{props.children}</p>}
    </div>
  );
}
const MODE: Readonly<Record<string, string>> = { paper: "On paper: live prices, no real money", sandbox: "On your sandbox account" };

function PortfolioCard(props: { p: Portfolio }): ReactNode {
  const { deployments: d, hunts: h } = props.p;
  return (
    <>
      <Head title="Your portfolio">
        {d.running + h.running} running, {d.count + h.count} in all
      </Head>
      <List
        empty="Nothing has run yet."
        rows={[
          ...d.items.slice(0, 8).map((x) => ({
            key: x.id,
            href: `/app/desk/${x.id}`,
            left: (
              <>
                <b className="font-medium">{x.name}</b> <span className="text-text-2">{x.symbol}</span> <Badge>{x.mode}</Badge>
              </>
            ),
            right: <Signed value={x.pnl_usd} text={money(x.pnl_usd.replace("-", ""))} />,
          })),
          ...h.items.slice(0, 8).map((x) => ({
            key: x.id,
            href: `/app/playbooks/${x.id}`,
            left: (
              <>
                <b className="font-medium">{x.name}</b> <span className="text-text-2">Pump.fun</span> <Badge>{x.mode}</Badge>
              </>
            ),
            right: <Sol value={x.pnl_sol} />,
          })),
        ]}
      />
    </>
  );
}

function draw(kind: string, data: unknown, prices: z.infer<typeof Chart> | null): ReactNode {
  switch (kind) {
    case "programs": {
      const p = Programs.parse(data);
      return (
        <>
          {p.current ? null : <KeptRules at={p.as_of} />}
          <ProgramTable programs={p.programs} />
        </>
      );
    }
    case "backtest":
      return <BacktestCard b={Backtest.parse(data)} chart={prices} />;
    case "match": {
      const m = Match.parse(data);
      return (
        <>
          <h2 className="display text-sum leading-7">Which challenge it fits</h2>
          <p className="mt-1 mb-3 text-text-2">{m.why}</p>
          <List
            empty="No tiers."
            rows={m.tiers.map((t) => ({
              key: t.program.id,
              left: (
                <>
                  <b className="font-medium">{t.program.name}</b> <span className="text-text-2 num">{money(t.program.account_size)}</span> {m.suggested === t.program.id ? <Badge tone="accent">{t.result.verdict === "passed" ? "Best fit" : "Closest fit"}</Badge> : null}
                </>
              ),
              right: (
                <>
                  <span className="mr-3 text-text-2">{VERDICT[t.result.verdict].label}</span>
                  <Signed value={t.result.net_pnl} text={money(t.result.net_pnl.replace("-", ""))} />
                </>
              ),
            }))}
          />
        </>
      );
    }
    case "validation": {
      const v = Validation.parse(data);
      return <ProofView validation={v} />;
    }
    case "readiness": {
      const r = Readiness.parse(data);
      return r.validation === null ? (
        <p>Not validated yet. Ask to validate it next.</p>
      ) : (
        <div className="grid gap-6">
          <ProofView validation={r.validation} />
          {r.paper?.runs.map((p) => (
            <Meter key={p.deployment} label="Paper time" live={p.status === "active"} done={p.passed} value={share(p.ran_ms, r.paper?.needs_ms ?? 0)} left={p.passed ? "Paper trial passed" : `${hoursOf(r.paper?.needs_ms ?? 0)} hours on paper`} right={timeLeft(p.ran_ms, r.paper?.needs_ms ?? 0)} />
          ))}
        </div>
      );
    }
    case "deployment":
      return <DeploymentCard d={DeploymentDetail.parse(data)} chart={prices} />;
    case "deployments":
      return (
        <List
          empty="Nothing is running."
          rows={z
            .array(Deployment)
            .parse(data)
            .map((d) => ({
              key: d.id,
              href: `/app/desk/${d.id}`,
              left: (
                <>
                  <b className="font-medium">{d.name}</b> <span className="text-text-2">{d.symbol}</span> <StatusBadge status={d.status} />
                </>
              ),
              right: <PnlOf d={d} />,
            }))}
        />
      );
    case "candles": {
      const c = Chart.parse(data);
      return <Prices title={c.symbol} chart={prices?.levels === undefined ? c : prices} />;
    }
    case "leaderboard": {
      const b = Board.parse(data);
      return b.entries.length === 0 ? <p>No one is on the leaderboard yet.</p> : <BoardList entries={b.entries} />;
    }
    case "sweep":
      return <SweepView parts={[Sweep.parse(data)]} />;
    case "hunt_preview":
      return <Funnel p={HuntPreview.parse(data)} />;
    case "hunts":
      return (
        <List
          empty="No Pump.fun strategies yet."
          rows={z
            .array(Hunt)
            .parse(data)
            .map((h) => ({
              key: h.id,
              href: `/app/playbooks/${h.id}`,
              left: (
                <>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <b className="font-medium">{h.name}</b> <HuntBadges h={h} />
                  </span>
                  <span className="mt-1 block text-text-2">{h.trial === null ? h.why : trialWords(h.trial)}</span>
                </>
              ),
              right: <Sol value={h.pnl_sol} />,
            }))}
        />
      );
    case "hunt": {
      const h = HuntDetail.parse(data);
      return (
        <div className="grid gap-6">
          <div>
            <h2 className="display text-sum leading-7">{h.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2">
              <HuntBadges h={h} />
              {h.reason ?? h.why}
            </p>
          </div>
          <Trial h={h} />
          <HuntFacts h={h} />
        </div>
      );
    }
    case "phases":
      return <PhasesView p={Phases.parse(data)} />;
    case "variables": {
      const v = VariablesSet.parse(data);
      return (
        <>
          <Head title={v.saved === null ? "A draft, not saved" : "Saved as a new version"}>{v.note}</Head>
          <VariableSpace variables={v.variables} />
        </>
      );
    }
    case "setup": {
      const s = SetupRead.parse(data);
      return (
        <div className="grid gap-6">
          <Prices title={s.symbol} chart={prices} circled={s.marks.map((m) => m.time)} />
          {s.rule === undefined ? <LevelChoice read={s} chosen={null} /> : <RuleView read={s} />}
        </div>
      );
    }
    case "inspect":
      return <InspectionView x={Inspection.parse(data)} Chart={PriceChart} />;
    case "optimise":
      return <OptimiseCard part={OptimisePart.parse(data)} />;
    case "check":
      return <CheckOutcome r={RecordCheck.parse(data)} />;
    case "scenario":
      return <ScenarioView r={ScenarioRun.parse(data)} Chart={PriceChart} />;
    case "compare":
      return <ComparisonGrid data={Comparison.parse(data)} />;
    case "started": {
      const r = StartedRun.parse(data);
      return (
        <Head title={r.again_from === undefined ? "Started" : "Started again"}>
          {MODE[r.mode] ?? r.mode}, inside {r.program} limits. <a href={`/app/desk/${r.deployment}`} className="link-accent">Watch it</a>
        </Head>
      );
    }
    case "stopped": {
      const r = StoppedRun.parse(data);
      return <Head title={r.status === "stopping" ? "Stopping" : "Not running"}>{r.note}</Head>;
    }
    case "pattern": {
      const l = PatternLook.parse(data);
      return (
        <div className="grid gap-6">
          <div>
            <Head title={l.words}>{l.now ? "It is there on the last closed bar." : `${l.timeframe} bars. Not there right now.`}</Head>
            <SureView sure={l.sure} words={l.sure_words} />
          </div>
          <Prices title={`${l.symbol}, where it came up`} chart={prices} spots={l.recent} spotName={l.words} />
        </div>
      );
    }
    case "alert": {
      const a = MarketAlert.parse(data);
      return (
        <>
          <Head title="Watching">{a.words}, {a.timeframe} bars</Head>
          <SureView sure={a.sure} words={a.sure_words} />
          <p className="mt-4">
            You will hear in your <a href="/app/alerts" className="link-accent">inbox</a> and wherever else you turned alerts on.
          </p>
        </>
      );
    }
    case "alerts": {
      const all = z.array(MarketAlert).parse(data);
      return all.length === 0 ? (
        <p>No alerts yet.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {all.map((a) => (
            <li key={a.id}>
              <AlertRow a={a} />
            </li>
          ))}
        </ul>
      );
    }
    case "portfolio":
      return <PortfolioCard p={Portfolio.parse(data)} />;
    case "product":
      return <BasketView basket={Basket.parse(data)} />;
    default:
      return null;
  }
}

const NOTHING = <p className="text-text-2">There is nothing to draw for this one. The answer is in the chat.</p>;

/** Without this, one part that fails to draw leaves the chat an empty box. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? NOTHING : this.props.children;
  }
}

function Drawn(props: { result: ToolResult; say: ((text: string) => void) | null }): ReactNode {
  const { say } = props;
  if (props.result.isError === true) return <p className="text-text-2">{props.result.content.find((c) => c.type === "text")?.text ?? "That did not work."}</p>;
  const e = Envelope.safeParse(props.result._meta?.["cognis/card"]);
  let body: ReactNode = null;
  try {
    body = e.success ? draw(e.data.kind, e.data.data, e.data.prices) : null;
  } catch {
    body = null;
  }
  if (body === null) return NOTHING;
  const asks = say === null || !e.success ? [] : asksFor(e.data.kind, e.data.data);
  return (
    <>
      <Guard>{body}</Guard>
      {asks.length === 0 || say === null ? null : (
        <div role="group" aria-label="Ask next" className="asks">
          {asks.map((a) => (
            <Button key={a.label} kind="secondary" onClick={() => say(a.text)}>
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

const WAITING: Readonly<Record<string, [title: string, step: string]>> = {
  backtest_playbook: ["Running the backtest", "Up to 3,000 bars, fees included"],
  sweep_playbook: ["Comparing versions", "Nine stops and targets for each market"],
  match_programs: ["Trying every account size", "The same rules under each one's limits"],
  run_validation: ["Testing on data it has not seen", "Three rounds, then the sealed last fifth"],
  test_product: ["Testing the basket", "Every strategy in it, together"],
  optimize_playbook: ["Tweaking the variables", "Nine versions, each on the same bars"],
  check_backtest: ["Running it again", "On the prices stored here"],
  run_scenario: ["Changing the market", "The same bars, with your events in them"],
  compare_playbooks: ["Putting them side by side", "Every strategy through every scenario"],
  inspect_playbook: ["Reading the file on real bars", "Its lines, its signals and its trades"],
  check_pattern: ["Looking back for the pattern", "How often it came up, and what came next"],
  create_alert: ["Setting the alert", "Judging the pattern on past bars first"],
  start_deployment: ["Starting it", "Checking the limits first"],
  restart_deployment: ["Starting it again", "The same version and the same limits"],
  stop_deployment: ["Stopping it", "Any open trade closes first"],
  set_variables: ["Changing the variables", "Checking the file still reads"],
  preview_token_hunt: ["Reading the newest tokens", "Each one against your filters"],
};
function Waiting(props: { tool: string | null }): ReactNode {
  const [title, step] = WAITING[props.tool ?? ""] ?? ["Reading Cognis", "One moment"];
  return <Working title={title} steps={[{ label: step, state: "now" }]} />;
}

function Card(): ReactNode {
  const [result, setResult] = useState<ToolResult | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [tool, setTool] = useState<string | null>(null);
  const [canSay, setCanSay] = useState(false);
  const chat = useRef<ReturnType<typeof joinChat> | null>(null);
  useEffect(() => {
    // Strict mode runs this twice in development; the chat should be greeted once.
    if (chat.current !== null) return;
    chat.current = joinChat({ theme: (t) => document.documentElement.setAttribute("data-theme", t), tool: setTool, canSay: () => setCanSay(true), result: setResult, cancelled: () => setCancelled(true) });
  }, []);
  // The observer waits for a painted frame, which a chat may not give a card out of view.
  useEffect(() => chat.current?.resize(), [result, cancelled, tool, canSay]);
  const home = z.object({ home: z.string() }).safeParse(result?._meta?.["cognis/card"]);
  // The card cannot leave its frame: links go through the chat, which may ask first.
  const click = (e: MouseEvent<HTMLDivElement>): void => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    const href = a?.getAttribute("href") ?? null;
    if (href === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (href.startsWith("https://")) chat.current?.openLink(href);
    else if (href.startsWith("/") && home.success) chat.current?.openLink(`${home.data.home}${href}`);
  };
  return (
    <div onClickCapture={click} className="p-4 text-body leading-5">
      <p className="card-head">
        <span aria-hidden />
        Cognis
      </p>
      {result !== null ? <Drawn result={result} say={canSay ? (text) => chat.current?.say(text) : null} /> : cancelled ? <p className="text-text-2">Stopped.</p> : <Waiting tool={tool} />}
    </div>
  );
}

const root = document.getElementById("root");
if (root !== null)
  createRoot(root).render(
    <StrictMode>
      <Card />
    </StrictMode>,
  );
