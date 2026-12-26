import { useEffect, useState, type ReactNode } from "react";
import { Crosshair, OctagonX, PenLine, Play, Plus, Search } from "lucide-react";
import type { Hunt, HuntDetail, HuntSpec } from "../api/schemas.js";
import { Facts, Meter, PageHead, Problem, Segmented, SliderField, Switch } from "../components/controls.js";
import { Funnel, HuntBadges, HuntFacts, hunting, Sol, Trial } from "../components/hunt.js";
import { Link } from "../components/shell.js";
import { Button, Failure, Loading, Stale } from "../components/ui.js";
import { Working } from "../components/working.js";
import { exitWords, PRESETS, shortUsd, START, trialWords } from "../domain/hunt.js";
import { share, timeLeft } from "../domain/steps.js";
import { useDeclineSwap, usePreviewHunt, useSignSwap, useStartHunt, useStartLiveHunt, useStopHunt } from "../hooks/actions.js";
import { usePolling, useWallets } from "../hooks/data.js";
import { useHunt, useHunts } from "../hooks/queries.js";

// Pump.fun: set filters and limits, see what matches now, run it on paper, then trade it from
// your own wallet, signing each trade.

export function HuntsPage(): ReactNode {
  const list = useHunts("all");
  usePolling(list, list.state === "ready" && list.data.some(hunting), 5000);
  if (list.state === "loading") return <Loading label="Loading your hunts" rows={4} />;
  if (list.state === "error") return <Failure what="Your hunts" error={list.error} retry={list.retry} />;
  return (
    <div className="screen">
      <PageHead
        title="Pump.fun"
        actions={
          <Button kind="primary" icon={Plus} href="/app/hunts/new">
            New hunt
          </Button>
        }
      >
        A hunt buys new tokens that pass your filters and stops at your limits.
      </PageHead>
      <Stale error={list.stale} />
      {list.data.length === 0 ? (
        <div className="panel grid justify-items-start gap-4">
          <p className="display text-[22px] leading-7">No hunts yet</p>
          <p className="text-text-2">Set your filters and see which tokens match right now. Nothing starts until you press start.</p>
          <Button kind="primary" size="large" icon={Crosshair} href="/app/hunts/new">
            Set up a hunt
          </Button>
        </div>
      ) : (
        <ul className="grid gap-3">
          {list.data.map((h) => (
            <li key={h.id}>
              <Row h={h} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row(props: { h: Hunt }): ReactNode {
  const { h } = props;
  return (
    <Link to={`/app/hunts/${h.id}`} className="run-card">
      <span className="block min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="mr-1 truncate text-[17px] font-semibold">{h.name}</span>
          <HuntBadges h={h} />
        </span>
        <span className="mt-2 flex items-baseline gap-3">
          <span className="display text-[24px] leading-none">{h.equity_sol} SOL</span>
          <Sol value={h.pnl_sol} />
        </span>
      </span>
      <span className="block min-w-0">
        {h.trial === null ? null : <Meter label="Trial time" live={hunting(h)} value={share(h.trial.ran_ms, h.trial.needs_ms)} done={h.trial.passed} left={trialWords(h.trial)} right={timeLeft(h.trial.ran_ms, h.trial.needs_ms)} />}
        <span className="mt-2 block text-[13px] text-text-2">{h.reason ?? h.why ?? "Starting."}</span>
      </span>
    </Link>
  );
}

const percent = (v: number): string => `${String(v)}%`;
const sols = (v: number): string => `${String(v)} SOL`;
const count = (v: number): string => v.toLocaleString("en-US");
const minutes = (v: number): string => (v < 60 ? `${String(v)} min` : v < 2_880 ? `${String(Math.round((v / 60) * 10) / 10)} h` : `${String(Math.round((v / 1_440) * 10) / 10)} days`);

/** A slider over fixed stops, for ranges too wide for even steps. */
function Stops(props: { label: string; stops: readonly number[]; value: number; show: (v: number) => string; change: (v: number) => void }): ReactNode {
  const at = props.stops.reduce((best, s, i) => (Math.abs(s - props.value) < Math.abs((props.stops[best] ?? 0) - props.value) ? i : best), 0);
  return <SliderField label={props.label} min={0} max={props.stops.length - 1} step={1} value={at} show={(i) => props.show(props.stops[i] ?? props.value)} change={(i) => props.change(props.stops[i] ?? props.value)} />;
}

const USD = [0, 2_000, 5_000, 10_000, 15_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000];
const CAPS = [50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 50_000_000, 1_000_000_000];
const AGES = [10, 30, 60, 180, 360, 720, 1_440, 4_320, 10_080, 43_200];
const YOUNG = [0, 1, 5, 10, 15, 30, 60, 120];
const PEOPLE = [0, 25, 50, 100, 150, 300, 500, 1_000, 2_500];
const HOLDS = [5, 10, 15, 30, 60, 120, 240, 720, 1_440];
const BANK = [1, 2, 5, 10, 20, 50];
const SIZES = [0.02, 0.05, 0.1, 0.2, 0.5, 1];
const LOSSES = [0.1, 0.25, 0.5, 1, 2, 5, 10];

export function NewHuntPage(): ReactNode {
  const [preset, setPreset] = useState<string>("new");
  const [h, setH] = useState<HuntSpec>(PRESETS[0]?.spec ?? START);
  const preview = usePreviewHunt();
  const start = useStartHunt();
  const shown = preview.result;
  const fresh = shown !== null && shown.key === JSON.stringify(h);
  const filters = (f: Partial<HuntSpec["filters"]>): void => setH({ ...h, filters: { ...h.filters, ...f } });
  const entry = (e: Partial<HuntSpec["entry"]>): void => setH({ ...h, entry: { ...h.entry, ...e } });
  const exit = (e: Partial<HuntSpec["exit"]>): void => setH({ ...h, exit: { ...h.exit, ...e } });
  const guard = (g: Partial<HuntSpec["guardrails"]>): void => setH({ ...h, guardrails: { ...h.guardrails, ...g } });
  const { filters: f, entry: e, exit: x, guardrails: g } = h;
  return (
    <div className="screen !gap-6">
      <PageHead title="New hunt">
        <Segmented
          label="Start from"
          value={preset}
          options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          change={(id) => {
            setPreset(id);
            const p = PRESETS.find((y) => y.id === id);
            if (p !== undefined) setH(p.spec);
          }}
        />
      </PageHead>
      <form
        className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"
        onSubmit={(ev) => {
          ev.preventDefault();
          void preview.run(h);
        }}
      >
        <div className="grid gap-4">
          <section className="panel grid gap-5" aria-labelledby="f-h">
            <h2 id="f-h" className="text-[17px] font-semibold">
              Which tokens
            </h2>
            <label className="block">
              <span className="mb-1 block text-[13px] text-text-2">Name</span>
              <input className="field" required maxLength={60} value={h.name} onChange={(ev) => setH({ ...h, name: ev.target.value })} />
            </label>
            <Segmented label="Stage" value={f.stage} options={[{ value: "any", label: "Any stage" }, { value: "curve", label: "On the curve" }, { value: "graduated", label: "Graduated" }]} change={(stage) => filters({ stage })} />
            <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <Stops label="Oldest" stops={AGES} value={f.max_age_min} show={minutes} change={(v) => filters({ max_age_min: v, min_age_min: Math.min(f.min_age_min, v - 5) })} />
              <Stops label="Liquidity, at least" stops={USD} value={f.min_liquidity_usd} show={shortUsd} change={(v) => filters({ min_liquidity_usd: v })} />
              <Stops label="Holders, at least" stops={PEOPLE} value={f.min_holders} show={count} change={(v) => filters({ min_holders: v })} />
              <SliderField label="Up in 5 minutes, at least" min={-20} max={50} step={1} value={e.min_change_5m_pct} show={percent} change={(v) => entry({ min_change_5m_pct: v })} />
            </div>
            <Switch label="Skip tokens whose maker can print more or freeze yours" on={f.safe_rights} change={(safe_rights) => filters({ safe_rights })} />
            <details>
              <summary className="cursor-pointer text-text-2 hover:text-text">More filters</summary>
              <div className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2">
                <Stops label="Youngest" stops={YOUNG.filter((v) => v < f.max_age_min)} value={f.min_age_min} show={minutes} change={(v) => filters({ min_age_min: v })} />
                <Stops label="Market cap, at least" stops={USD.filter((v) => v < f.max_mcap_usd)} value={f.min_mcap_usd} show={shortUsd} change={(v) => filters({ min_mcap_usd: v })} />
                <Stops label="Market cap, at most" stops={CAPS.filter((v) => v > f.min_mcap_usd)} value={f.max_mcap_usd} show={shortUsd} change={(v) => filters({ max_mcap_usd: v })} />
                <Stops label="Traders in an hour, at least" stops={PEOPLE} value={f.min_traders_1h} show={count} change={(v) => filters({ min_traders_1h: v })} />
                <Stops label="Traded in an hour, at least" stops={USD} value={f.min_volume_1h_usd} show={shortUsd} change={(v) => filters({ min_volume_1h_usd: v })} />
                <SliderField label="Maker holds, at most" min={0} max={100} step={1} value={f.max_dev_pct} show={percent} change={(v) => filters({ max_dev_pct: v })} />
                <SliderField label="Top holders, at most" min={0} max={100} step={5} value={f.max_top_holders_pct} show={percent} change={(v) => filters({ max_top_holders_pct: v })} />
                <SliderField label="Up in 5 minutes, at most" min={e.min_change_5m_pct + 1} max={300} step={1} value={e.max_change_5m_pct} show={percent} change={(v) => entry({ max_change_5m_pct: v })} />
                <SliderField label="Buyers, at least" min={0} max={90} step={5} value={e.min_buy_share_pct} show={percent} change={(v) => entry({ min_buy_share_pct: v })} />
              </div>
            </details>
          </section>

          <section className="panel grid gap-5" aria-labelledby="x-h">
            <h2 id="x-h" className="text-[17px] font-semibold">
              When to sell
            </h2>
            <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <SliderField label="Stop" min={3} max={90} step={1} value={x.stop_loss_pct} show={(v) => `-${percent(v)}`} change={(v) => exit({ stop_loss_pct: v })} />
              <SliderField label="Target" min={5} max={500} step={5} value={x.take_profit_pct} show={(v) => `+${percent(v)}`} change={(v) => exit({ take_profit_pct: v })} />
              <SliderField label="Falls from its high" min={3} max={90} step={1} value={x.trailing_pct ?? 90} show={percent} change={(v) => exit({ trailing_pct: v })} />
              <Stops label="Longest hold" stops={HOLDS} value={x.max_hold_min} show={minutes} change={(v) => exit({ max_hold_min: v })} />
            </div>
          </section>
        </div>

        <div className="grid gap-4 lg:sticky lg:top-16">
          <section className="panel grid gap-5" aria-labelledby="g-h">
            <h2 id="g-h" className="text-[17px] font-semibold">
              Guardrails
            </h2>
            <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <Stops label="Bankroll" stops={BANK} value={g.bankroll_sol} show={sols} change={(v) => guard({ bankroll_sol: v, total_loss_sol: Math.min(g.total_loss_sol, v), daily_loss_sol: Math.min(g.daily_loss_sol, v) })} />
              <Stops label="Per token" stops={SIZES.filter((v) => v < g.daily_loss_sol)} value={g.per_trade_sol} show={sols} change={(v) => guard({ per_trade_sol: v })} />
              <Stops label="Stop for the day at" stops={LOSSES.filter((v) => v > g.per_trade_sol && v <= g.total_loss_sol)} value={g.daily_loss_sol} show={(v) => `-${sols(v)}`} change={(v) => guard({ daily_loss_sol: v })} />
              <Stops label="Stop for good at" stops={LOSSES.filter((v) => v >= g.daily_loss_sol && v <= g.bankroll_sol)} value={g.total_loss_sol} show={(v) => `-${sols(v)}`} change={(v) => guard({ total_loss_sol: v })} />
              <SliderField label="Open at once" min={1} max={5} step={1} value={g.max_open} show={String} change={(v) => guard({ max_open: v })} />
              <SliderField label="Losses in a row" min={1} max={20} step={1} value={g.max_losses_in_row} show={String} change={(v) => guard({ max_losses_in_row: v })} />
              <SliderField label="Trades a day" min={1} max={200} step={1} value={g.max_trades_per_day} show={String} change={(v) => guard({ max_trades_per_day: v })} />
              <SliderField label="Cost to buy and sell back" min={1} max={30} step={0.5} value={g.max_round_trip_pct} show={percent} change={(v) => guard({ max_round_trip_pct: v })} />
            </div>
          </section>
          <section className="panel grid gap-4" aria-live="polite">
            {preview.busy ? <Working title="Reading the newest tokens" steps={[{ label: "Newest, most traded, fastest moving", state: "now" }]} /> : shown === null ? <p className="text-text-2">See which tokens pass right now, and which filter turns the rest away.</p> : <div className={fresh ? undefined : "opacity-60"}><Funnel p={shown.data} /></div>}
            <Problem error={preview.error} />
            <Problem error={start.error} />
            <div className="flex flex-wrap gap-2">
              <Button kind={fresh ? "ghost" : "primary"} size="large" type="submit" icon={Search} busy={preview.busy}>
                {shown === null ? "See matches" : "Look again"}
              </Button>
              <Button kind={fresh ? "primary" : "ghost"} size="large" icon={Play} busy={start.busy} onClick={() => void start.run(h)}>
                Start on paper
              </Button>
            </div>
          </section>
        </div>
      </form>
    </div>
  );
}

export function HuntPage(props: { id: string }): ReactNode {
  const res = useHunt(props.id);
  const on = res.state === "ready" && hunting(res.data);
  usePolling(res, on, 5000);
  const refresh = res.state === "ready" ? res.refresh : () => undefined;
  const stop = useStopHunt(refresh);
  if (res.state === "loading") return <Loading label="Loading the hunt" rows={5} />;
  if (res.state === "error") return <Failure what="This hunt" error={res.error} retry={res.retry} />;
  const h = res.data;
  return (
    <div className="screen">
      <Stale error={res.stale} />
      <PageHead
        title={h.name}
        actions={
          on ? (
            <button type="button" disabled={stop.busy || h.status === "stopping"} onClick={() => void stop.run(h.id)} className="inline-flex h-10 items-center gap-2 rounded-full border border-loss px-5 font-medium text-loss hover:bg-loss/10 disabled:opacity-50">
              <OctagonX aria-hidden size={18} strokeWidth={1.75} />
              {h.status === "stopping" ? "Stopping" : "Stop and sell"}
            </button>
          ) : undefined
        }
      >
        <span className="flex flex-wrap items-center gap-2">
          <HuntBadges h={h} />
          Pump.fun
        </span>
        <span role="status" className="mt-3 block text-[15px] text-text">
          {h.reason ?? h.why ?? "Starting."}
          {on && h.looked_at > 0 ? <span className="text-text-2 num"> {h.matched} of {h.looked_at} tokens match.</span> : null}
        </span>
        <Problem error={stop.error} />
      </PageHead>
      {h.asks.length === 0 ? null : <Asks h={h} refresh={refresh} />}
      {h.trial === null ? null : (
        <section className="panel grid gap-6" aria-label="Trial">
          <Trial h={h} />
          {h.trial.passed ? h.live_open ? <GoLive h={h} /> : <p className="text-text-2">Live pump.fun trading is off on this server. Keep it on paper.</p> : null}
        </section>
      )}
      <HuntFacts h={h} />
      <Setup spec={h.hunt} />
    </div>
  );
}

function Setup(props: { spec: HuntSpec }): ReactNode {
  const { filters: f, exit: x, guardrails: g } = props.spec;
  return (
    <details>
      <summary className="section-h cursor-pointer">Setup</summary>
      <Facts
        items={[
          { label: "Age", value: `${minutes(f.min_age_min)} to ${minutes(f.max_age_min)}` },
          { label: "Liquidity", value: `${shortUsd(f.min_liquidity_usd)}+` },
          { label: "Holders", value: `${count(f.min_holders)}+` },
          { label: "Stop", value: `-${percent(x.stop_loss_pct)}` },
          { label: "Target", value: `+${percent(x.take_profit_pct)}` },
          { label: "Per token", value: sols(g.per_trade_sol) },
          { label: "Day stops at", value: `-${sols(g.daily_loss_sol)}` },
          { label: "Ends at", value: `-${sols(g.total_loss_sol)}` },
        ]}
      />
    </details>
  );
}

/** The wallets found in this browser, as one choice. */
function useWalletChoice(): { name: string | null; picker: ReactNode } {
  const all = useWallets();
  const [name, setName] = useState<string | null>(null);
  const chosen = all.find((w) => w.name === name)?.name ?? all[0]?.name ?? null;
  if (chosen === null) return { name: null, picker: <p className="text-text-2">No Solana wallet found in this browser. Install one, such as Phantom, and reload.</p> };
  return { name: chosen, picker: all.length < 2 ? null : <Segmented label="Wallet" value={chosen} options={all.map((w) => ({ value: w.name, label: w.name }))} change={setName} /> };
}

function GoLive(props: { h: Hunt }): ReactNode {
  const wallet = useWalletChoice();
  const live = useStartLiveHunt();
  const [confirm, setConfirm] = useState("");
  return (
    <div className="grid gap-4 border-t border-border pt-6">
      <div>
        <h2 className="display text-[22px] leading-7">Trade it with real SOL</h2>
        <p className="mt-1 max-w-xl text-text-2">You sign every buy and every sale in your wallet. If you are away, a stop cannot sell for you, and a token can go to zero.</p>
      </div>
      {wallet.picker}
      <label className="block max-w-xs">
        <span className="mb-1 block text-[13px] text-text-2">
          Type <b className="text-text">TRADE LIVE</b>
        </span>
        <input className="field" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </label>
      <div>
        <Button kind="primary" size="large" icon={Play} busy={live.busy} disabled={wallet.name === null || confirm !== "TRADE LIVE"} onClick={() => void live.run(props.h.id, wallet.name ?? "", confirm)}>
          Start live
        </Button>
      </div>
      <Problem error={live.error} />
    </div>
  );
}

function Asks(props: { h: HuntDetail; refresh: () => void }): ReactNode {
  const { h } = props;
  const wallet = useWalletChoice();
  const sign = useSignSwap(props.refresh);
  const no = useDeclineSwap(props.refresh);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <section aria-labelledby="ask-h">
      <h2 id="ask-h" className="section-h">
        Sign in your wallet
      </h2>
      {wallet.picker}
      <ul className="mt-2 grid gap-2">
        {h.asks.map((a) => {
          const left = a.expires_at === null ? null : Math.max(0, Math.ceil((a.expires_at - now) / 1000));
          return (
            <li key={a.id} className="need">
              <span>
                <b>
                  {a.kind === "buy" ? "Buy" : "Sell"} {a.symbol}
                </b>{" "}
                <span className="num">{a.kind === "buy" ? `for ${a.amount_sol ?? ""} SOL` : `(${exitWords(a.exit ?? "")})`}</span>
                {left === null ? null : <span className="text-text-2 num"> {left === 0 ? "Too late to sign" : `${String(left)} s left`}</span>}
              </span>
              <span className="flex gap-2">
                <Button kind="ghost" disabled={no.busy || sign.busy} onClick={() => void no.run(h.id, a.id)}>
                  {a.kind === "buy" ? "Skip" : "Keep it"}
                </Button>
                <Button kind="primary" icon={PenLine} busy={sign.busy} disabled={wallet.name === null || h.wallet === null} onClick={() => void sign.run(h.id, a.id, wallet.name ?? "", h.wallet ?? "")}>
                  {left === 0 ? "Check it" : "Sign"}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-2">
        <Problem error={sign.error ?? no.error} />
      </div>
    </section>
  );
}
