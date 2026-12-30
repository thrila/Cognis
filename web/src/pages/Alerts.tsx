import { Bell, BellRing, Bot, CandlestickChart, Check, Copy, Send, Smartphone, Trash2, Webhook, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { InboxItem, MarketAlert } from "../api/schemas.js";
import { AlertRow, SureView } from "../components/alerts.js";
import { PageHead, Problem, Segmented, SliderField, Tabs } from "../components/controls.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { Link } from "../components/shell.js";
import { Button, cx, Empty, Failure, Loading, Skeleton } from "../components/ui.js";
import { ago } from "../domain/format.js";
import { draftOf, partsOf, PATTERNS, patternWire, SIDE, type PatternDraft } from "../domain/pattern.js";
import { TIMEFRAMES } from "../domain/strategy-file.js";
import { useAddAlert, useDropAlert, useDropChannel, useInstall, useMarkRead, usePushHere, useTelegram, useWebhook } from "../hooks/actions.js";
import { useAlerts, useChannels, useChart, useInbox, useMarkets, usePatternLook, usePushState } from "../hooks/queries.js";

// What happened, what is being watched for, and where the news goes.

type View = "inbox" | "watching" | "where";
const VIEWS = [
  { value: "inbox", label: "What happened" },
  { value: "watching", label: "Watching for" },
  { value: "where", label: "Where it goes" },
] as const;

export function AlertsPage(props: { search: string }): ReactNode {
  const market = new URLSearchParams(props.search).get("market");
  const [view, setView] = useState<View>(market === null ? "inbox" : "watching");
  return (
    <div className="screen">
      <PageHead
        title="Alerts"
        actions={
          view === "watching" ? null : (
            <Button kind="primary" icon={BellRing} onClick={() => setView("watching")}>
              New alert
            </Button>
          )
        }
      >
        Hear when a market does what you are waiting for.
      </PageHead>
      <Tabs<View> label="Alerts" id="al" value={view} items={VIEWS} change={setView} />
      <div id="al-panel" role="tabpanel" aria-labelledby={`al-${view}`}>
        {view === "inbox" ? <Inbox /> : view === "watching" ? <Watching market={market} /> : <Where />}
      </div>
    </div>
  );
}

const ICON: Readonly<Record<string, LucideIcon>> = { agent: Bot, alert: CandlestickChart, watch: CandlestickChart };
const target = (n: InboxItem): string | null => (n.links === null ? null : n.links.run !== undefined ? `/app/runs/${n.links.run}` : n.links.market !== undefined ? `/app/markets/${n.links.market}` : null);

function Inbox(): ReactNode {
  const inbox = useInbox();
  const read = useMarkRead();
  if (inbox.state === "loading") return <Loading label="Loading your inbox" rows={5} />;
  if (inbox.state === "error") return <Failure what="Your inbox" error={inbox.error} retry={inbox.retry} />;
  const unread = inbox.data.filter((n) => !n.read).map((n) => n.id);
  if (inbox.data.length === 0)
    return (
      <Empty icon={Bell} title="Nothing yet">
        Alerts, runs that stop and notes from your agent land here.
      </Empty>
    );
  return (
    <div className="grid gap-4">
      {unread.length === 0 ? null : (
        <div className="flex items-center justify-between gap-4">
          <span className="text-text-2">{unread.length} unread</span>
          <Button kind="ghost" icon={Check} busy={read.busy} onClick={() => void read.run(unread)}>
            Mark all read
          </Button>
        </div>
      )}
      <Problem error={read.error} />
      <ul className="inbox">
        {inbox.data.map((n) => {
          const Icon = ICON[n.source] ?? Bell;
          const to = target(n);
          return (
            <li key={n.id} data-unread={n.read ? undefined : ""} data-severity={n.severity}>
              <i>
                <Icon aria-hidden size={18} strokeWidth={1.75} />
              </i>
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <b className="font-medium">
                    {n.read ? null : <span className="sr-only">Unread. </span>}
                    {n.title}
                    {n.count > 1 ? <span className="text-text-2 num"> ×{n.count}</span> : null}
                  </b>
                  <time className="text-note text-text-2" dateTime={new Date(n.created_at).toISOString()}>
                    {ago(n.created_at, Date.now())}
                  </time>
                </p>
                {n.body === "" ? null : <p className="mt-0.5 whitespace-pre-line text-text-2">{n.body}</p>}
                <p className="mt-1 flex flex-wrap gap-x-4 text-note">
                  {n.agent === null ? null : <span className="text-text-2">From {n.agent}</span>}
                  {n.label === null ? null : <span className="text-text-2">{n.label}</span>}
                  {to === null ? null : (
                    <Link to={to} className="link-accent">
                      Open
                    </Link>
                  )}
                  {n.read ? null : (
                    <button type="button" className="link-accent" onClick={() => void read.run([n.id])}>
                      Mark read
                    </button>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Watching(props: { market: string | null }): ReactNode {
  const alerts = useAlerts("all");
  const refresh = alerts.state === "ready" ? alerts.refresh : undefined;
  const added = useCallback(() => refresh?.(), [refresh]);
  return (
    <div className="grid gap-10">
      <NewAlert market={props.market} added={added} />
      <section aria-labelledby="have-h">
        <h2 id="have-h" className="section-h">
          Your alerts
        </h2>
        {alerts.state === "loading" ? <Loading label="Loading your alerts" rows={3} /> : null}
        {alerts.state === "error" ? <Failure what="Your alerts" error={alerts.error} retry={alerts.retry} /> : null}
        {alerts.state !== "ready" ? null : alerts.data.length === 0 ? (
          <p className="text-text-2">None yet. Your agent can set these too: ask it to alert you.</p>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {alerts.data.map((a) => (
              <li key={a.id}>
                <Own a={a} gone={added} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Own(props: { a: MarketAlert; gone: () => void }): ReactNode {
  const drop = useDropAlert(props.gone);
  return (
    <>
      <AlertRow
        a={props.a}
        action={
          <Button kind="ghost" icon={Trash2} busy={drop.busy} onClick={() => void drop.run(props.a.id)}>
            Remove<span className="sr-only"> {props.a.name}</span>
          </Button>
        }
      />
      <Problem error={drop.error} />
    </>
  );
}

/** The value once it has stopped changing, so a slider asks once and not at every step. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return settled;
}

function NewAlert(props: { market: string | null; added: () => void }): ReactNode {
  const markets = useMarkets("all");
  const [symbol, setSymbol] = useState(props.market ?? "SOL");
  const [timeframe, setTimeframe] = useState("1h");
  const [draft, setDraft] = useState<PatternDraft>(() => draftOf("breakout"));
  const [set, setSet] = useState<string | null>(null);
  const { added } = props;
  const add = useAddAlert(
    useCallback(() => {
      setSet(symbol);
      added();
    }, [added, symbol]),
  );
  const pattern = patternWire(draft);
  const now = pattern === null ? null : JSON.stringify({ symbol, timeframe, pattern });
  const asked = useSettled(now, 350);
  const look = usePatternLook(asked);
  const chart = useChart(`${symbol} ${timeframe} 300`);
  const parts = partsOf(draft.kind);
  const fresh = look.state === "ready" && asked === now;
  return (
    <section aria-label="New alert" className="alert-new">
      <div className="panel grid content-start gap-5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
          <label className="grid gap-1.5">
            <span className="text-text-2">Market</span>
            <select className="field" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {markets.state === "ready" ? markets.data.map((m) => <option key={m.symbol}>{m.symbol}</option>) : <option>{symbol}</option>}
            </select>
          </label>
          <Segmented label="Bars" value={timeframe} options={TIMEFRAMES.map((t) => ({ value: t.value, label: t.value }))} change={setTimeframe} />
        </div>
        <div className="grid gap-2">
          <span className="text-text-2">Tell me about a</span>
          <div role="group" aria-label="Pattern" className="flex flex-wrap gap-1.5">
            {PATTERNS.map((p) => (
              <button key={p.kind} type="button" className="chip" aria-pressed={p.kind === draft.kind} onClick={() => setDraft(draftOf(p.kind))}>
                {p.label}
              </button>
            ))}
          </div>
          <p className="text-note text-text-2">{parts.about}</p>
        </div>
        {parts.sides.length === 0 ? null : <Segmented label="Which way" value={draft.side} options={parts.sides.map((s) => ({ value: s, label: SIDE[s] }))} change={(side) => setDraft({ ...draft, side })} />}
        {parts.numbers.map((n) => (
          <SliderField key={n.name} label={n.label} min={n.min} max={n.max} step={n.step} value={draft.numbers[n.name] ?? n.first} show={String} change={(v) => setDraft({ ...draft, numbers: { ...draft.numbers, [n.name]: v } })} />
        ))}
        {draft.kind !== "price" ? null : (
          <label className="grid gap-1.5">
            <span className="text-text-2">Price, in dollars</span>
            <input className="field num" inputMode="decimal" value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })} />
          </label>
        )}
        {draft.kind === "trend_cross" && pattern === null ? <p className="text-warn">The fast average must be shorter than the slow one.</p> : null}
        <Button kind="primary" size="large" icon={BellRing} busy={add.busy} disabled={pattern === null} onClick={() => void add.run({ symbol, timeframe, pattern })}>
          Alert me
        </Button>
        <Problem error={add.error} />
        <p role="status" className={cx("text-accent-text", (set !== symbol || add.busy) && "sr-only")}>
          {set === null ? "" : `Watching ${set}. You will hear when it comes up.`}
        </p>
      </div>
      <div className={cx("grid min-w-0 content-start gap-6", !fresh && look.state === "ready" && "opacity-60")} aria-busy={!fresh}>
        {asked === null ? <p className="text-text-2">Type a price to see how often it was crossed.</p> : null}
        {asked !== null && look.state === "loading" ? <Skeleton className="h-28 w-full" /> : null}
        {asked !== null && look.state === "error" ? <Failure what="How sure it is" error={look.error} retry={look.retry} /> : null}
        {look.state !== "ready" ? null : (
          <div>
            <h2 className="mb-3 text-lead font-medium">Did it work before?</h2>
            <SureView sure={look.data.sure} words={look.data.sure_words} />
          </div>
        )}
        {chart.state !== "ready" ? (
          <Skeleton className="h-80 w-full" />
        ) : (
          <PriceChart
            title={`${symbol}, ${timeframe}`}
            bars={chart.data.candles}
            {...(look.state === "ready" && look.data.symbol === symbol && look.data.timeframe === timeframe ? { spots: look.data.recent, spotName: "It came up" } : {})}
            height={320}
            source="Garuda. The dots are where you would have been told."
            summary={look.state === "ready" ? `${look.data.words} came up ${String(look.data.recent.length)} times on these bars.` : `${symbol} prices.`}
          />
        )}
      </div>
    </section>
  );
}

function Place(props: { icon: LucideIcon; title: string; on: boolean; about: ReactNode; children?: ReactNode }): ReactNode {
  const Icon = props.icon;
  return (
    <li className="place">
      <i data-on={props.on ? "" : undefined}>
        <Icon aria-hidden size={20} strokeWidth={1.7} />
      </i>
      <div className="min-w-0">
        <h2 className="font-semibold">
          {props.title} {props.on ? <span className="font-normal text-accent-text">On</span> : null}
        </h2>
        <div className="text-text-2">{props.about}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">{props.children}</div>
    </li>
  );
}

function Where(): ReactNode {
  const channels = useChannels("all");
  const refreshChannels = channels.state === "ready" ? channels.refresh : undefined;
  const again = useCallback(() => refreshChannels?.(), [refreshChannels]);
  const drop = useDropChannel(again);
  if (channels.state === "loading") return <Loading label="Loading where alerts go" rows={4} />;
  if (channels.state === "error") return <Failure what="Where alerts go" error={channels.error} retry={channels.retry} />;
  const have = (kind: "telegram" | "webhook"): string | null => channels.data.find((c) => c.kind === kind)?.target ?? null;
  return (
    <>
      <ul className="grid gap-3">
        <Place icon={Bell} title="Inbox" on about="Always, under the bell." />
        <ThisDevice />
        <Telegram target={have("telegram")} drop={() => void drop.run("telegram")} busy={drop.busy} />
        <Hook target={have("webhook")} drop={() => void drop.run("webhook")} busy={drop.busy} then={again} />
      </ul>
      <Problem error={drop.error} />
      <Install />
    </>
  );
}

function ThisDevice(): ReactNode {
  const state = usePushState("all");
  const refresh = state.state === "ready" ? state.refresh : undefined;
  const again = useCallback(() => refresh?.(), [refresh]);
  const p = usePushHere(state.state === "ready" ? state.data.key : null, again);
  const { offer } = useInstall();
  const others = state.state === "ready" ? state.data.devices : [];
  const off = state.state === "ready" && state.data.key === null;
  const about =
    off ? "Not set up on this server yet."
    : p.here === "blocked" ? "Blocked. Allow notifications for this site in your browser's settings."
    : p.here === "unsupported" ? (offer === "ios" ? "Add Cognis to your Home Screen first, then open it from there." : "This browser cannot do this here.")
    : others.length === 0 ? "Even when Cognis is closed." : `Going to ${others.map((d) => d.label).join(", ")}.`;
  return (
    <>
      <Place icon={Smartphone} title="This device" on={p.here === "on" && !off} about={about}>
        {off || (p.here !== "on" && p.here !== "off") ? null : p.here === "on" ? (
          <Button kind="secondary" busy={p.off.busy} onClick={() => void p.off.run()}>
            Turn off
          </Button>
        ) : (
          <Button kind="primary" busy={p.on.busy} onClick={() => void p.on.run()}>
            Turn on
          </Button>
        )}
      </Place>
      <Problem error={p.on.error ?? p.off.error} />
    </>
  );
}

function Telegram(props: { target: string | null; drop: () => void; busy: boolean }): ReactNode {
  const t = useTelegram();
  return (
    <>
      <Place
        icon={Send}
        title="Telegram"
        on={props.target !== null}
        about={
          t.code === null ? (
            props.target === null ? "A message from the Cognis bot." : `To ${props.target}.`
          ) : (
            <>
              Send <code className="font-mono text-text">{t.code.send}</code> to the Cognis bot within 10 minutes.
            </>
          )
        }
      >
        {t.code === null ? null : (
          <Button kind="ghost" icon={Copy} onClick={() => void navigator.clipboard.writeText(t.code?.send ?? "")}>
            Copy
          </Button>
        )}
        {props.target === null ? (
          <Button kind="secondary" busy={t.busy} onClick={() => void t.run()}>
            {t.code === null ? "Connect" : "New code"}
          </Button>
        ) : (
          <Button kind="ghost" busy={props.busy} onClick={props.drop}>
            Disconnect
          </Button>
        )}
      </Place>
      <Problem error={t.error} />
    </>
  );
}

function Hook(props: { target: string | null; drop: () => void; busy: boolean; then: () => void }): ReactNode {
  const w = useWebhook(props.then);
  const [url, setUrl] = useState("");
  return (
    <>
      <Place
        icon={Webhook}
        title="Webhook"
        on={props.target !== null}
        about={
          w.secret !== null ? (
            <>
              Signing secret, shown once: <code className="break-all font-mono text-text">{w.secret}</code>
            </>
          ) : props.target !== null ? (
            <span className="break-all">{props.target}</span>
          ) : (
            "Signed messages to your own server."
          )
        }
      >
        {props.target !== null ? (
          <Button kind="ghost" busy={props.busy} onClick={props.drop}>
            Remove
          </Button>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void w.run(url);
            }}
          >
            <input className="field !w-64 max-w-full" type="url" required aria-label="Webhook address" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button kind="secondary" type="submit" busy={w.busy}>
              Add
            </Button>
          </form>
        )}
      </Place>
      <Problem error={w.error} />
    </>
  );
}

/** Offered here, where a phone matters most, and only while the browser says it can. */
function Install(): ReactNode {
  const { offer, install, dismiss } = useInstall();
  if (offer === "none") return null;
  return (
    <aside className="install" aria-label="Install Cognis">
      <img src="/brand/icon-192.png" alt="" width={56} height={56} />
      <div className="min-w-0 flex-1">
        <h2 className="text-lead font-semibold">Keep Cognis on this device</h2>
        <p className="text-text-2">{offer === "ios" ? "Tap Share, then Add to Home Screen. Alerts can then reach you here." : "Its own window and icon, and alerts when it is closed."}</p>
      </div>
      {offer === "ready" ? (
        <Button kind="primary" onClick={install}>
          Install
        </Button>
      ) : null}
      <Button kind="ghost" onClick={dismiss}>
        Not now
      </Button>
    </aside>
  );
}
