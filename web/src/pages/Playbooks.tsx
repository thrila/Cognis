import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { FlaskConical, Play, Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { Backtest, Match } from "../api/schemas.js";
import { BacktestView, marksOf, money, VERDICT } from "../components/backtest.js";
import { PricePanel } from "./PricePanel.js";
import { ProofView } from "../components/proof.js";
import { Link } from "../components/shell.js";
import { RiskReward, SetupSketch } from "../components/sketch.js";
import { Stage } from "../components/stage.js";
import { Badge, Button, cx, Failure, IconButton, Loading, Signed } from "../components/ui.js";
import { ago } from "../domain/format.js";
import { METRICS, OPS, readOut, rulesOf, TEMPLATES, TIMEFRAMES, type Rule, type Spec } from "../domain/playbook.js";
import { useLaunch, useProve, useSavedPlaybook, useValidate, type Launch } from "../hooks/actions.js";
import { useConnections, useMarkets, usePlaybook, usePlaybooks, useReadiness } from "../hooks/queries.js";

// Playbooks: write the rules, test them on every challenge, then put them to work.

export function PlaybooksPage(): ReactNode {
  const list = usePlaybooks("all");
  const now = Date.now();
  return (
    <div className="screen">
      <Stage
        seed={2}
        title="Write the rules once. Let them trade."
        actions={
          <>
            <Button kind="primary" size="large" icon={Plus} href="/app/playbooks/new">
              New playbook
            </Button>
            <Button kind="ghost" size="large" href="/app/connect">
              Have my agent write one
            </Button>
          </>
        }
      >
        A playbook trades one market: when to get in, when to get out, how much to risk. Test it against a real challenge&rsquo;s limits, then run it on paper or on your own venue account.
      </Stage>

      <section aria-labelledby="mine-h">
        <h2 id="mine-h" className="display mb-4 text-[22px]">
          Yours
        </h2>
        {list.state === "loading" ? <Loading label="Loading playbooks" rows={3} /> : null}
        {list.state === "error" ? <Failure what="Your playbooks" error={list.error} retry={list.retry} /> : null}
        {list.state === "ready" && list.data.length === 0 ? <p className="text-text-2">None saved yet. Pick a setup below, or ask your agent to write one.</p> : null}
        {list.state === "ready" && list.data.length > 0 ? (
          <ul className="divide-y divide-border border-y border-border">
            {list.data.map((p) => (
              <li key={p.id}>
                <Link to={`/app/playbooks/${p.id}`} className="grid items-center gap-x-8 gap-y-2 px-1 py-4 hover:bg-text/4 md:grid-cols-[minmax(0,1fr)_auto_120px]">
                  <span className="min-w-0">
                    <span className="block text-[16px] font-medium">
                      {p.name} <span className="font-normal text-text-2">v{p.version}</span>
                    </span>
                    <span className="mt-0.5 block text-text-2">
                      {p.spec.side === "long" ? "Buys" : "Sells short"} {p.symbol} on {p.spec.timeframe} bars, risking up to {p.spec.risk.risk_per_trade_pct}% a trade
                    </span>
                  </span>
                  <RiskReward stop={p.spec.exit.stop_loss_pct} take={p.spec.exit.take_profit_pct} />
                  <span className="text-text-2 md:text-right">{ago(p.created_at, now)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section aria-labelledby="tpl-h">
        <h2 id="tpl-h" className="display text-[22px]">
          Start from a setup
        </h2>
        <p className="mb-5 mt-1 max-w-2xl text-text-2">Starting points, not recommendations. Over the last 90 days most of these lost money, so expect to change them.</p>
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {TEMPLATES.map((t) => (
            <li key={t.id}>
              <Link to={`/app/playbooks/new?from=${t.id}`} className="setup">
                <SetupSketch id={t.id} />
                <span className="mt-5 block text-[17px] font-semibold">{t.title}</span>
                <span className="mt-1 block text-text-2">{t.idea}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function NewPlaybookPage(props: { search: string }): ReactNode {
  const from = new URLSearchParams(props.search).get("from");
  const spec = (TEMPLATES.find((t) => t.id === from) ?? TEMPLATES[0])?.spec;
  return spec === undefined ? null : <Builder key={from ?? "new"} initial={spec} saved={null} />;
}

export function PlaybookPage(props: { id: string }): ReactNode {
  const p = usePlaybook(props.id);
  if (p.state === "loading") return <Loading label="Loading the playbook" />;
  if (p.state === "error") return <Failure what="This playbook" error={p.error} retry={p.retry} />;
  return <Builder key={`${p.data.id}@${String(p.data.version)}`} initial={p.data.spec} saved={`${p.data.id}@${String(p.data.version)}`} />;
}

function Builder(props: { initial: Spec; saved: string | null }): ReactNode {
  const [spec, setSpec] = useState<Spec>(props.initial);
  const [tier, setTier] = useState<string | null>(null);
  const prove = useProve();
  const saved = useSavedPlaybook(props.saved === null ? null : { ref: props.saved, key: JSON.stringify(props.initial) });
  const key = JSON.stringify(spec);
  const fresh = prove.proof !== null && prove.proof.key === key;
  const test = (program: string | null): void => {
    setTier(program);
    void prove.run(spec, program);
  };

  return (
    <div className="grid lg:min-h-full lg:grid-cols-[400px_minmax(0,1fr)]">
      <form
        className="space-y-6 border-b border-border bg-surface p-4 lg:border-r lg:border-b-0 lg:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          test(tier);
        }}
      >
        <Rules spec={spec} change={setSpec} />
        <div className="space-y-3 border-t border-border pt-5">
          <p className="text-[13px] leading-5 text-text-2">{readOut(spec)}</p>
          <Button kind="primary" type="submit" icon={FlaskConical} busy={prove.busy}>
            {prove.busy ? "Testing" : fresh ? "Test again" : "Test it"}
          </Button>
          {prove.error === null ? null : (
            <p role="alert" className="text-loss">
              {prove.error.message}
              {prove.error.fix === undefined ? "" : `. ${prove.error.fix}`}
            </p>
          )}
        </div>
      </form>

      <div className="min-w-0 p-4 pb-16 lg:p-8">
        {prove.proof === null ? (
          <div className="flex h-full min-h-[280px] flex-col justify-center">
            <h2 className="display max-w-md text-[28px] leading-8">See if it survives before you pay for a challenge.</h2>
            <p className="mt-3 max-w-md text-[15px] leading-6 text-text-2">First a quick test: up to 3,000 past bars with fees, under every challenge&rsquo;s limits. That is about four months of hourly bars, or sixteen of 4-hour ones. Then validation on data the test never showed you.</p>
          </div>
        ) : (
          <div className={cx("space-y-8", !fresh && "opacity-60")}>
            {fresh ? null : (
              <p role="status" className="text-warn">
                You changed the rules. These results are for the last test.
              </p>
            )}
            <Tested backtest={prove.proof.backtest} />
            <Tiers match={prove.proof.match} shown={prove.proof.backtest.program.id} pick={test} busy={prove.busy} />
            <Clear spec={spec} backtest={prove.proof.backtest} fresh={fresh} saved={saved} />
          </div>
        )}
      </div>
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
      <div className="grid grid-cols-3 gap-2">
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

      <fieldset>
        <legend className="mb-2 text-[14px] font-semibold">Risk</legend>
        <div className="grid grid-cols-3 gap-2">
          <Num label="Per trade" unit="%" min={0.05} max={2} step={0.05} value={spec.risk.risk_per_trade_pct} change={(v) => change({ ...spec, risk: { ...spec.risk, risk_per_trade_pct: v } })} />
          <Num label="Leverage" unit="x" min={0.1} max={25} step={0.1} value={spec.risk.max_leverage} change={(v) => change({ ...spec, risk: { ...spec.risk, max_leverage: v } })} />
          <Num label="Rest" unit="bars" min={0} max={500} step={1} value={spec.risk.cooldown_bars} change={(v) => change({ ...spec, risk: { ...spec.risk, cooldown_bars: v } })} />
        </div>
      </fieldset>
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
      <div className="mt-2 grid grid-cols-3 items-end gap-2">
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
  const top = useRef<HTMLDivElement | null>(null);
  const marks = useMemo(() => marksOf(result.recent_trades), [result]);
  // On a narrow screen the results sit under the form, so bring them into view.
  useEffect(() => {
    if (window.matchMedia("(max-width: 1023px)").matches) top.current?.scrollIntoView({ block: "start" });
  }, [props.backtest]);
  return (
    <div ref={top} className="scroll-mt-16">
      <BacktestView backtest={props.backtest}>
        <PricePanel title={`${symbol}, where it traded`} symbol={symbol} timeframe={timeframe} from={result.from} to={result.to} marks={marks} />
      </BacktestView>
    </div>
  );
}

function Tiers(props: { match: Match; shown: string; pick: (id: string) => void; busy: boolean }): ReactNode {
  const { match } = props;
  return (
    <section aria-labelledby="tier-h">
      <h2 id="tier-h" className="text-[17px] font-semibold">
        Which challenge it fits
      </h2>
      <p className="mt-1 max-w-2xl text-text-2">
        {match.why}
        {match.suggested !== null && match.tiers.find((t) => t.program.id === match.suggested)?.result.verdict !== "passed" ? " It would not have passed in this time, so try it on paper before you pay for anything." : ""}
      </p>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {match.tiers.map((t) => {
          const on = t.program.id === props.shown;
          return (
            <li key={t.program.id}>
              <button type="button" aria-pressed={on} disabled={props.busy} onClick={() => props.pick(t.program.id)} className={cx("grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-2 py-3 text-left hover:bg-surface sm:grid-cols-[1.3fr_0.7fr_1.3fr_auto]", on && "bg-surface")}>
                <span className="font-medium">
                  {t.program.name} <span className="font-normal text-text-2 num">{money(t.program.account_size)}</span>
                  {match.suggested === t.program.id ? (
                    <span className="ml-2">
                      <Badge tone="accent">{t.result.verdict === "passed" ? "Best fit" : "Closest fit"}</Badge>
                    </span>
                  ) : null}
                </span>
                <span className="text-right text-text-2 sm:text-left">
                  <span className="num">{money(t.program.fee)}</span> fee
                </span>
                <span className={t.result.verdict === "breached" ? "text-loss" : "text-text-2"}>{VERDICT[t.result.verdict].label}</span>
                <Signed value={t.result.net_pnl} text={money(t.result.net_pnl.replace("-", ""))} className="text-right" />
              </button>
            </li>
          );
        })}
      </ul>
      {match.referral === null ? null : (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button kind="secondary" href={match.referral.url}>
            Get a challenge at Garuda
          </Button>
          <p className="max-w-md text-[13px] text-text-2">{match.referral.disclosure}</p>
        </div>
      )}
    </section>
  );
}

/** Validation, then the start, for the version these exact rules were saved as. */
function Clear(props: { spec: Spec; backtest: Backtest; fresh: boolean; saved: ReturnType<typeof useSavedPlaybook> }): ReactNode {
  const { saved, spec, backtest } = props;
  const program = backtest.program;
  const ref = saved.key === JSON.stringify(spec) ? saved.ref : null;
  const readiness = useReadiness(ref === null ? null : `${ref} ${program.id}`);
  const refresh = readiness.state === "ready" ? readiness.refresh : null;
  // Validating saves first, which is when readiness begins to load: by the time it ends, the
  // function to reload it is a newer one than when the button was pressed.
  const latest = useRef(refresh);
  latest.current = refresh;
  const validate = useValidate(
    saved.save,
    useCallback(() => latest.current?.(), []),
  );
  const ready = ref !== null && readiness.state === "ready" ? readiness.data : null;
  return (
    <>
      <section aria-labelledby="val-h">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="max-w-xl">
            <h2 id="val-h" className="text-[17px] font-semibold">
              Validate it
            </h2>
            <p className="mt-1 text-text-2">
              The test above can flatter a playbook you tuned to it. This sizes it on early bars, tests it on later ones three times, then plays a sealed last fifth once.
            </p>
          </div>
          <Button kind={ready?.validation?.result.passed === true ? "secondary" : "primary"} icon={ShieldCheck} busy={validate.busy} disabled={!props.fresh} onClick={() => void validate.run(spec, program.id)}>
            {validate.busy ? "Validating" : ready?.validation == null ? `Validate on ${program.name}` : "Validate again"}
          </Button>
        </div>
        {validate.error === null ? null : (
          <p role="alert" className="mt-3 text-loss">
            {validate.error.message}
            {validate.error.fix === undefined ? "" : `. ${validate.error.fix}`}
          </p>
        )}
        {ready?.validation == null ? null : <ProofView readiness={ready} validation={ready.validation} />}
      </section>
      <Start spec={spec} backtest={backtest} fresh={props.fresh} save={saved.save} tradable={ready?.tradable === true} validated={ready?.validation?.result.passed === true} />
    </>
  );
}

function Start(props: { spec: Spec; backtest: Backtest; fresh: boolean; save: ReturnType<typeof useSavedPlaybook>["save"]; tradable: boolean; validated: boolean }): ReactNode {
  const connections = useConnections("all");
  const launch = useLaunch(props.save);
  const [where, setWhere] = useState("paper");
  const [confirm, setConfirm] = useState("");
  const all = connections.state === "ready" ? connections.data.connections : [];
  const connection = all.find((c) => c.id === where) ?? null;
  const live = connection?.mode === "live";
  const go = (): void => {
    const how: Launch =
      connection === null
        ? { mode: "paper", program: props.backtest.program.id }
        : connection.mode === "live"
          ? { mode: "live", connection: connection.id, program: connection.tier, confirm }
          : { mode: "sandbox", connection: connection.id };
    void launch.run(props.spec, how);
  };
  return (
    <section aria-labelledby="start-h" className="card p-5">
      <h2 id="start-h" className="text-[17px] font-semibold">
        Put it to work
      </h2>
      <div role="radiogroup" aria-label="Where to run it" className="mt-3 grid gap-2 sm:grid-cols-2">
        <Choice on={connection === null} pick={() => setWhere("paper")} title="Paper" text={`Live venue prices, simulated ${props.backtest.program.name} account. Nothing is sent.`} />
        {all.map((c) => (
          <Choice
            key={c.id}
            on={connection?.id === c.id}
            pick={() => {
              setWhere(c.id);
              setConfirm("");
            }}
            title={c.label}
            text={c.mode === "live" ? `Live evaluation, ${c.tier}. Orders are really placed.` : "The venue's sandbox. Orders are practice orders."}
          />
        ))}
        {all.length === 0 ? (
          <Link to="/app/venues" className="rounded-[10px] border border-dashed border-control-border p-3 text-text-2 hover:text-text">
            <span className="block font-medium text-text">Trade a challenge</span>
            Connect a venue account, or open one.
          </Link>
        ) : null}
      </div>
      {live ? (
        <div className="mt-4 space-y-3 border-l-2 border-warn pl-4">
          <p className="max-w-xl">
            This trades a challenge you paid for. The guardrails stop trading at your limits, but a fast market can fill past a stop, so a breach stays possible. It starts only once this exact version has passed validation and a paper run on that tier.
          </p>
          <label className="block max-w-xs">
            <span className="mb-1 block text-[13px] text-text-2">
              Type <b className="text-text">TRADE LIVE</b> to confirm
            </span>
            <input className="field" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button kind="primary" icon={Play} busy={launch.busy} disabled={!props.fresh || (live && (confirm !== "TRADE LIVE" || (connection.tier === props.backtest.program.id && !props.tradable)))} onClick={go}>
          {live ? "Start live" : connection === null ? "Start on paper" : "Start in the sandbox"}
        </Button>
        {props.fresh ? <span className="text-[13px] text-text-2">{live && !props.tradable ? "Not ready for live yet: it needs a passed validation and paper run on this tier." : props.validated ? "Uses the position size from its validation. This run counts towards going live." : "Saves this playbook, then opens the desk. Validate first if this run should count towards going live."}</span> : <span className="text-[13px] text-text-2">Test the new rules first.</span>}
      </div>
      {launch.error === null ? null : (
        <p role="alert" className="mt-3 text-loss">
          {launch.error.message}
          {launch.error.fix === undefined ? "" : `. ${launch.error.fix}`}
        </p>
      )}
    </section>
  );
}

function Choice(props: { on: boolean; pick: () => void; title: string; text: string }): ReactNode {
  return (
    <button type="button" role="radio" aria-checked={props.on} onClick={props.pick} className={cx("rounded-[10px] border p-3 text-left", props.on ? "border-accent-line bg-accent/8" : "border-border hover:border-control-border")}>
      <span className="block font-medium">{props.title}</span>
      <span className="text-text-2">{props.text}</span>
    </button>
  );
}
