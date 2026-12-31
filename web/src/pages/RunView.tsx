import { useCallback, useEffect, useMemo, type ReactNode } from "react";
import { Activity, CheckCircle, Columns, ExternalLink, Pause, Play, Radio, SkipForward, Square, XCircle, FastForward } from "lucide-react";
import type { Report, Run, Timeline } from "../api/schemas.js";
import { TimeChart, type Band, type Line, type Mark } from "../components/charts.js";
import { Badge, Button, Empty, Failure, IconButton, Loading, Metric, Section, ShockChip, Signed, cx } from "../components/ui.js";
import { formatMicro, formatPrice, plotNumber, shortAddress, signedMicro, signedPct, tickClock } from "../domain/format.js";
import { checkLabel } from "../domain/runs.js";
import { equitySummary, priceSummary } from "../domain/summaries.js";
import type { Action } from "../hooks/actions.js";
import { usePlayback, SPEEDS, type Playback } from "../hooks/playback.js";
import { useStopRun } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useExplain, useNames, useRun, useTimeline, type Names } from "../hooks/queries.js";

// The run view (docs/ui-spec.md "Run view"): price per pool with shock bands and fills, the
// equity curve under it, the event log at the foot; the report in the inspector; replay
// controls in the floating toolbar.

const SOURCE = (tape: string): string => `Data by Coingecko API, recorded on ${tape}. Simulated.`;

export function useRunPage(id: string): { canvas: ReactNode; inspector: ReactNode; toolbar: ReactNode; crumb: string } {
  const run = useRun(id);
  const names = useNames();
  usePolling(run, run.state === "ready" && run.data.status === "running");
  const stop = useStopRun(useCallback(() => {
    if (run.state === "ready") run.refresh();
  }, [run]));
  const timeline = useTimeline(run.state === "ready" && run.data.status === "done" ? id : null);
  const explain = useExplain(run.state === "ready" && run.data.status === "done" ? id : null);
  const t = timeline.state === "ready" ? timeline.data : null;
  const playback = usePlayback(t?.first_tick ?? 0, t?.last_tick ?? 0);

  const shockStarts = useMemo(() => (t === null ? [] : t.shocks.flatMap((s) => (s.start_tick === null ? [] : [s.start_tick])).sort((a, b) => a - b)), [t]);
  useKeys(playback, shockStarts, t !== null);

  if (run.state === "loading") return { canvas: <Loading label="Loading the run" rows={8} />, inspector: <Loading label="Loading the report" />, toolbar: null, crumb: id };
  if (run.state === "error") return { canvas: <Failure what="The run" error={run.error} retry={run.retry} />, inspector: null, toolbar: null, crumb: id };
  const r = run.data;
  const crumb = `${names.strategy(r.strategy)} · ${names.scenario(r.scenario)}`;
  const live = r.status === "running" && r.live !== null ? <LiveBar run={r} stop={stop} /> : null;
  if (live !== null && r.report !== null)
    return { crumb, canvas: <Canvas names={names} run={r} report={r.report} timeline={timeline} explain={explain} playback={playback} live={live} />, inspector: <Inspector run={r} report={r.report} />, toolbar: null };
  if (r.status !== "done" || r.report === null)
    return {
      canvas: (
        <Empty icon={live === null ? Activity : Radio} title={live !== null ? "Waiting for the next recorded tick." : r.status === "running" ? "This run is still running." : `This run is ${r.status}.`} action={live}>
          {r.error ?? (live !== null ? "A live run sees only ticks recorded after it started. Its report appears with the first one." : "Its report appears here once it finishes.")}
        </Empty>
      ),
      inspector: null,
      toolbar: null,
      crumb,
    };

  return {
    crumb,
    canvas: <Canvas names={names} run={r} report={r.report} timeline={timeline} explain={explain} playback={playback} live={null} />,
    inspector: <Inspector run={r} report={r.report} />,
    toolbar: t === null ? null : <Toolbar playback={playback} first={t.first_tick} last={t.last_tick} shockStarts={shockStarts} />,
  };
}

function useKeys(p: Playback, shockStarts: readonly number[], enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el instanceof HTMLButtonElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") {
        e.preventDefault();
        p.toggle();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        p.step();
      } else if (e.key === "n" || e.key === "N") {
        const next = shockStarts.find((s) => s > (p.cursor ?? -1));
        if (next !== undefined) p.seek(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p, shockStarts, enabled]);
}

/** A live run's state: the ticks its report covers so far, and a way to end it now. */
function LiveBar(props: { run: Run; stop: Action<[string]> }): ReactNode {
  const { run, stop } = props;
  const w = run.live;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-3 py-2 text-note" role="status">
      <Badge tone="accent">
        <Radio aria-hidden size={12} /> Live
      </Badge>
      <span className="text-text-2">
        {w === null || w.through_tick === null ? (
          <>From tick <span className="num">{w?.from_tick ?? 0}</span>, nothing recorded yet.</>
        ) : (
          <>Ticks <span className="num">{w.from_tick}</span> to <span className="num">{w.through_tick}</span> so far. Updates every 3 seconds; the hash is set when it stops.</>
        )}
      </span>
      <span className="ml-auto flex items-center gap-2">
        {stop.error === null ? null : <span className="text-loss">Not stopped: {stop.error.message}</span>}
        <Button kind="secondary" icon={Square} busy={stop.busy} onClick={() => void stop.run(run.id)}>
          Stop run
        </Button>
      </span>
    </div>
  );
}

function Canvas(props: { names: Names; run: Run; report: Report; timeline: ReturnType<typeof useTimeline>; explain: ReturnType<typeof useExplain>; playback: Playback; live: ReactNode }): ReactNode {
  const { run, report, timeline, playback } = props;
  const bandsOf = (t: Timeline, pool: string | null): Band[] =>
    t.shocks.flatMap((s) => (s.start_tick === null || s.end_tick === null || (pool !== null && !s.pools.includes(pool)) ? [] : [{ kind: s.kind, from: s.start_tick, to: s.end_tick }]));
  const equity: Line[] = useMemo(() => [{ name: "Equity (USDC)", color: "--series-1", points: (report.equity_curve ?? []).map((p) => ({ tick: p.tick, value: p.equity_usdc })) }], [report]);
  const fills = report.fills ?? [];

  return (
    <div className="space-y-3 p-3 pb-24">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-head font-semibold leading-[26px]">{props.names.scenario(run.scenario)}</h1>
        <span className="text-text-2">
          {props.names.strategy(run.strategy)} on {props.names.tape(run.tape)}
        </span>
        {props.live === null ? <Badge tone="neutral">{run.status}</Badge> : null}
        <span className="ml-auto">
          <Button kind="ghost" icon={Columns} href={`/app/compare?runs=${run.id}`}>
            Compare
          </Button>
        </span>
      </header>

      {props.live}
      {/* Prices per pool and the plain-English timeline exist once a run has finished. */}
      {timeline.state === "loading" && props.live === null ? <Loading label="Loading prices" rows={4} shape="chart" /> : null}
      {timeline.state === "error" ? <Failure what="Prices" error={timeline.error} retry={timeline.retry} /> : null}
      {timeline.state === "ready"
        ? timeline.data.pools.map((p) => {
            const bands = bandsOf(timeline.data, p.pool);
            const lines: Line[] = [{ name: "Price (USD)", color: "--series-1", points: p.points.map((x) => ({ tick: x.tick, value: plotNumber(x.price_usd) })) }];
            const marks: Mark[] = fills.flatMap((f) => (f.pool === p.pool && f.kind === "fill" ? [f] : [])).map((f) => ({ tick: f.tick, side: f.side, text: `${f.side === "buy" ? "Buy" : "Sell"} ${formatMicro(f.usdc, 0)}` }));
            return (
              <TimeChart
                key={p.pool}
                title={`Pool ${shortAddress(p.pool)}`}
                source={SOURCE(run.tape)}
                summary={priceSummary(p.points.map((x) => ({ tick: x.tick, price: x.price_usd })), bands)}
                lines={lines}
                bands={bands}
                marks={marks}
                cursor={playback.cursor}
                format={(v) => formatPrice(v.toFixed(8))}
                tableLabel={`Price of pool ${p.pool} by tick`}
                height={160}
              />
            );
          })
        : null}

      <TimeChart
        title="Equity"
        source={`${SOURCE(run.tape)} Starting balance 10,000 USDC.`}
        summary={equitySummary("This run", equity[0]?.points ?? [], timeline.state === "ready" ? bandsOf(timeline.data, null) : [])}
        lines={equity}
        bands={timeline.state === "ready" ? bandsOf(timeline.data, null) : []}
        cursor={playback.cursor}
        format={(v) => v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}
        tableLabel="Equity in USDC by tick"
        height={200}
      />

      {props.live === null ? <EventLog explain={props.explain} cursor={playback.cursor} seek={playback.seek} /> : null}
    </div>
  );
}

function EventLog(props: { explain: ReturnType<typeof useExplain>; cursor: number | null; seek: (t: number) => void }): ReactNode {
  const e = props.explain;
  return (
    <section aria-labelledby="events" className="card">
      <h2 id="events" className="px-3 pt-2 text-note font-semibold">
        What happened
      </h2>
      {e.state === "loading" ? <Loading label="Loading the event log" rows={3} /> : null}
      {e.state === "error" ? <Failure what="The event log" error={e.error} retry={e.retry} /> : null}
      {e.state === "ready" ? (
        <ol className="max-h-72 overflow-auto px-1 py-1">
          {e.data.map((line, i) => {
            const m = /^tick (\d+): (.*)$/.exec(line);
            const tick = m === null ? null : Number(m[1]);
            const past = tick !== null && props.cursor !== null && tick > props.cursor;
            return (
              <li key={i}>
                {tick === null ? (
                  <p className="px-2 py-1">{line}</p>
                ) : (
                  <button type="button" onClick={() => props.seek(tick)} className={cx("flex w-full gap-3 rounded-input px-2 py-1 text-left hover:bg-text/6", past && "text-text-2")}>
                    <span className="w-14 shrink-0 num text-text-2">{tickClock(tick)}</span>
                    <span>{m?.[2]}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

function Inspector(props: { run: Run; report: Report }): ReactNode {
  const { report: r, run } = props;
  const failed = r.checks.filter((c) => !c.passed).length;
  return (
    <div>
      <Section title="Result" id="result">
        <div className="grid grid-cols-2 gap-2">
          <Metric label="Net P&L">
            <Signed value={r.net_pnl.micro} text={signedMicro(r.net_pnl.micro)} />
          </Metric>
          <Metric label="Return">
            <Signed value={r.net_pnl_pct} text={signedPct(r.net_pnl_pct)} />
          </Metric>
          <Metric label="Stress score" hint="100 is unshaken">
            {r.stress_score}
          </Metric>
          <Metric label="Max drawdown">{r.max_drawdown_pct}</Metric>
          <Metric label="Trades">{r.trades}</Metric>
          <Metric label="Win rate">{r.win_rate_pct}</Metric>
        </div>
        <p className="mt-2 text-small text-text-2">
          Final equity {r.final_equity.text}. In the market {r.time_in_market_pct} of the time.
        </p>
      </Section>

      <Section title={`Behaviour checks · ${failed === 0 ? "all passed" : `${String(failed)} failed`}`} id="checks">
        <ul className="space-y-1.5">
          {r.checks.map((c) => (
            <li key={c.name} className="flex items-start gap-2">
              {c.passed ? <CheckCircle aria-hidden size={16} className="mt-0.5 shrink-0 text-gain" /> : <XCircle aria-hidden size={16} className="mt-0.5 shrink-0 text-loss" />}
              <span>
                <span className="sr-only">{c.passed ? "Passed: " : "Failed: "}</span>
                {checkLabel(c.name)}
                {!c.passed && c.evidence_ticks.length > 0 ? <span className="block text-small text-text-2">at {c.evidence_ticks.slice(0, 5).map(tickClock).join(", ")}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Shock reactions" id="shocks">
        {r.shocks.length === 0 ? (
          <p className="text-text-2">No shocks in this scenario.</p>
        ) : (
          <ul className="space-y-2">
            {r.shocks.map((s, i) => (
              <li key={i} className="space-y-1">
                <ShockChip kind={s.kind} suffix={s.start_tick === null ? "never fired" : `at ${tickClock(s.start_tick)}`} />
                <p className="text-small text-text-2">
                  {!s.exposed
                    ? "Not exposed when it hit."
                    : s.ticks_to_close === null
                      ? `Exposed and never closed. Lost ${s.loss.text}.`
                      : `Exposed; closed ${String(s.ticks_to_close)} s later. Lost ${s.loss.text}.`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {r.fees === undefined ? null : (
        <Section title="Costs" id="costs">
          <dl className="grid grid-cols-[1fr_auto] gap-y-1">
            <dt className="text-text-2">Pool fees</dt>
            <dd className="text-right num">{r.fees.pool.text}</dd>
            <dt className="text-text-2">Slippage</dt>
            <dd className="text-right num">{r.fees.slippage.text}</dd>
            <dt className="text-text-2">Network</dt>
            <dd className="text-right num">{r.fees.network.text}</dd>
          </dl>
        </Section>
      )}

      <Section title="Proof" id="proof">
        {run.devnet_url === null ? (
          <p className="text-text-2">Not anchored on devnet.</p>
        ) : (
          <a className="inline-flex items-center gap-1 text-accent-text hover:underline" href={run.devnet_url} target="_blank" rel="noreferrer">
            <CheckCircle aria-hidden size={14} /> Anchored on Solana devnet <ExternalLink aria-hidden size={12} />
          </a>
        )}
        {run.report_hash === null ? null : (
          <p className="mt-1 break-all font-mono text-micro text-text-2" title="SHA-256 of the canonical report">
            {run.report_hash}
          </p>
        )}
      </Section>
    </div>
  );
}

function Toolbar(props: { playback: Playback; first: number; last: number; shockStarts: readonly number[] }): ReactNode {
  const p = props.playback;
  const next = props.shockStarts.find((s) => s > (p.cursor ?? -1));
  return (
    <div role="toolbar" aria-label="Replay" className="glass pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-tile border border-border px-2 py-1.5">
      <IconButton icon={p.playing ? Pause : Play} label={p.playing ? "Pause" : "Play"} shortcut="Space" onClick={p.toggle} />
      <IconButton icon={SkipForward} label="Step one tick" shortcut="ArrowRight" onClick={p.step} />
      <IconButton icon={FastForward} label="Jump to next shock" shortcut="N" disabled={next === undefined} onClick={() => (next === undefined ? undefined : p.seek(next))} />
      <div role="radiogroup" aria-label="Speed" className="mx-1 inline-flex h-8 items-center rounded-button bg-text/8 p-0.5">
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={p.speed === s}
            onClick={() => p.setSpeed(s)}
            className={cx("h-7 min-w-9 rounded-button px-2 text-small num", p.speed === s ? "bg-surface font-semibold shadow-sm" : "text-text-2 hover:text-text")}
          >
            {s}×
          </button>
        ))}
      </div>
      <label className="flex min-w-0 flex-1 basis-40 items-center gap-2 px-1 text-small text-text-2">
        <span className="sr-only">Position</span>
        <input
          type="range"
          min={props.first}
          max={props.last}
          value={p.cursor ?? props.last}
          onChange={(e) => p.seek(Number(e.target.value))}
          className="min-w-0 flex-1 accent-[var(--accent)] sm:w-48"
          aria-valuetext={`${tickClock(p.cursor ?? props.last)}, tick ${String(p.cursor ?? props.last)}`}
        />
        <span className="w-12 num" aria-live="off">
          {tickClock(p.cursor ?? props.last)}
        </span>
      </label>
      {p.cursor === null ? null : (
        <Button kind="ghost" onClick={() => p.seek(null)}>
          Show all
        </Button>
      )}
    </div>
  );
}
