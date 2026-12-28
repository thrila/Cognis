import { LogPanel } from "./LogPanel.js";
import { useEffect, useState, type ReactNode } from "react";
import { OctagonX, PenLine, Play, Search } from "lucide-react";
import type { Hunt, HuntDetail } from "../api/schemas.js";
import { PageHead, Problem, Segmented } from "../components/controls.js";
import { Funnel, HuntBadges, HuntFacts, hunting, Trial } from "../components/hunt.js";
import { VenueSwitch } from "../components/venue.js";
import { Button, Failure, Loading, Stale } from "../components/ui.js";
import { Working } from "../components/working.js";
import { exitWords, LAUNCHPADS, paperOnly, toggled } from "../domain/hunt.js";
import { VenueMark } from "../components/ui/VenueMark.js";
import { bodyOf, coloured, fitParams, withLaunchpads, type Draft } from "../domain/strategy-file.js";
import { newStrategy } from "../domain/venue.js";
import { Link } from "../components/shell.js";
import { FileCard, Reference, Variables } from "./FileCard.js";
import { useCheck, useDeclineSwap, usePreviewHunt, useSignSwap, useStartHunt, useStartLiveHunt, useStopHunt } from "../hooks/actions.js";
import { usePolling, useVenueWallet, useWallets } from "../hooks/data.js";
import { useHunt, useLanguage } from "../hooks/queries.js";

// A strategy for new tokens (a token hunt in the API): the same file and editor as any other, what
// it would buy now, a run on paper, then trades from your own wallet, each one signed.

export function NewHuntPage(props: { search: string }): ReactNode {
  const from = new URLSearchParams(props.search).get("from");
  const old = useHunt(from?.startsWith("hunt_") === true ? from : null);
  const lang = useLanguage("all");
  if (lang.state === "loading" || (from?.startsWith("hunt_") === true && old.state === "loading")) return <Loading label="Loading the editor" rows={8} />;
  if (lang.state === "error") return <Failure what="The editor" error={lang.error} retry={lang.retry} />;
  const { examples, language } = lang.data.tokens;
  const first = examples.find((e) => e.id === from) ?? examples[0];
  if (first === undefined) return null;
  const mine = old.state === "ready" ? old.data : null;
  return (
    <TokenBuilder
      key={mine?.id ?? first.id}
      title={mine?.name ?? first.title}
      initial={mine === null ? { source: first.source, params: {} } : { source: mine.file.source, params: mine.file.params }}
      starters={mine === null ? examples.map((e) => ({ id: e.id, title: e.title, on: e === first })) : []}
      language={language}
    />
  );
}

/** The same editor as every other strategy. What is beside it is the market now, since new tokens have no past to test on. */
function TokenBuilder(props: { title: string; initial: Draft; starters: readonly { id: string; title: string; on: boolean }[]; language: string }): ReactNode {
  const [draft, setDraft] = useState<Draft>(props.initial);
  const check = useCheck(draft);
  const preview = usePreviewHunt();
  const start = useStartHunt();
  const token = check.good?.token ?? null;
  const broken = check.at?.valid === false;
  const body = bodyOf(draft);
  const shown = preview.result;
  const fresh = shown !== null && shown.key === JSON.stringify(body);
  const params = token?.params ?? null;
  // Editing the file can take away a variable, or move its bounds: values it has no place for go.
  useEffect(() => {
    if (params !== null) setDraft((d) => (Object.keys(d.params).length === Object.keys(fitParams(d.params, { params })).length ? d : { ...d, params: fitParams(d.params, { params }) }));
  }, [params]);
  const source = (text: string): void => setDraft({ ...draft, source: text });
  const said = token === null ? (check.good === null ? null : 'This file is for markets. Add venue = "pumpfun" to trade new tokens.') : `${String(token.money.per_trade_sol)} SOL a token, ${String(token.money.max_open)} at once. Stops for the day at -${String(token.money.daily_loss_sol)} SOL and for good at -${String(token.money.total_loss_sol)} SOL.`;
  return (
    <div className="screen !gap-6">
      <VenueSwitch at="pumpfun" />
      <PageHead title={check.good?.name ?? props.title}>{token?.about ?? ""}</PageHead>
      {props.starters.length === 0 ? null : (
        <nav aria-label="Start from" className="flex flex-wrap gap-1.5">
          {props.starters.map((s) => (
            <Link key={s.id} to={newStrategy("pumpfun", s.id)} current={s.on} className="chip chip-link">
              {s.title}
            </Link>
          ))}
        </nav>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <FileCard draft={draft} check={check} change={source} said={said} />
        <aside className="grid gap-4 lg:sticky lg:top-16">
          {token === null ? null : (
            <div className="panel grid gap-6">
              <div>
                <h2 className="mb-3 text-lead font-semibold" id="lp-h">
                  Launchpads
                </h2>
                <div role="group" aria-labelledby="lp-h" className="flex flex-wrap gap-2">
                  {LAUNCHPADS.map((l) => (
                    <button key={l.id} type="button" className="chip" aria-pressed={token.launchpads.includes(l.id)} onClick={() => source(withLaunchpads(draft.source, toggled(token.launchpads, l.id)))}>
                      {l.id === "pump.fun" ? <VenueMark venue="pumpfun" size={16} /> : null}
                      {l.name}
                    </button>
                  ))}
                </div>
                {paperOnly(token.launchpads) ? <p className="mt-2 text-note text-text-2">Paper only. Real trades are open on Pump.fun alone.</p> : null}
              </div>
              {token.params.length === 0 ? null : <Variables params={token.params} draft={draft} change={setDraft} />}
            </div>
          )}
          <section className="panel grid gap-4" aria-live="polite">
            {preview.busy ? (
              <Working title="Reading the newest tokens" steps={[{ label: "Newest, most traded, fastest moving", state: "now" }]} />
            ) : shown === null ? (
              <p className="text-text-2">New tokens have no past to test on. See what the file would buy right now, then run it on paper.</p>
            ) : (
              <div className={fresh ? undefined : "opacity-60"}>
                <Funnel p={shown.data} />
              </div>
            )}
            <Problem error={preview.error} />
            <Problem error={start.error} />
            <div className="flex flex-wrap gap-2">
              <Button kind={fresh ? "ghost" : "primary"} size="large" icon={Search} busy={preview.busy} disabled={broken || token === null} onClick={() => void preview.run(body)}>
                {shown === null ? "See matches" : "Look again"}
              </Button>
              <Button kind={fresh ? "primary" : "ghost"} size="large" icon={Play} busy={start.busy} disabled={broken || token === null} onClick={() => void start.run(body)}>
                Start on paper
              </Button>
            </div>
          </section>
        </aside>
      </div>
      <Reference text={props.language} />
    </div>
  );
}

export function HuntPage(props: { id: string }): ReactNode {
  const res = useHunt(props.id);
  const on = res.state === "ready" && hunting(res.data);
  usePolling(res, on, 5000);
  const refresh = res.state === "ready" ? res.refresh : () => undefined;
  const stop = useStopHunt(refresh);
  if (res.state === "loading") return <Loading label="Loading the strategy" rows={5} />;
  if (res.state === "error") return <Failure what="This strategy" error={res.error} retry={res.retry} />;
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
        <span role="status" className="mt-3 block text-lead text-text">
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
      <LogPanel run={h.id} live={on} unit="SOL" />
      <Setup h={h} />
    </div>
  );
}

/** The file it runs, as it was started. Changing it starts another, with a trial of its own. */
function Setup(props: { h: Hunt }): ReactNode {
  const { file } = props.h;
  const passed = Object.entries(file.params);
  return (
    <details>
      <summary className="section-h cursor-pointer">The file</summary>
      <div className="mt-3 grid gap-3">
        {file.older ? <p className="text-text-2">Made with the older filters. This file trades the same way.</p> : null}
        {passed.length === 0 ? null : <p className="num text-text-2">With {passed.map(([k, v]) => `${k} = ${String(v)}`).join(", ")}</p>}
        <pre className="code code-read num">
          {coloured(file.source).map((p, i) => (p.tone === "plain" ? p.text : <span key={i} data-tone={p.tone}>{p.text}</span>))}
        </pre>
        <div>
          <Button kind="secondary" icon={PenLine} href={newStrategy("pumpfun", props.h.id)}>
            Change it
          </Button>
        </div>
      </div>
    </details>
  );
}

/** The wallets found in this browser, as one choice. */
function useWalletChoice(): { name: string | null; picker: ReactNode } {
  const all = useWallets();
  const [name, setName] = useState<string | null>(null);
  const kept = useVenueWallet();
  const chosen = all.find((w) => w.name === (name ?? kept?.name))?.name ?? all[0]?.name ?? null;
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
        <h2 className="display text-sum leading-7">Trade it with real SOL</h2>
        <p className="mt-1 max-w-xl text-text-2">You sign every buy and every sale in your wallet. If you are away, a stop cannot sell for you, and a token can go to zero.</p>
      </div>
      {wallet.picker}
      <label className="block max-w-xs">
        <span className="mb-1 block text-note text-text-2">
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
