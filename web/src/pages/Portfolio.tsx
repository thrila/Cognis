import { useState, type FormEvent, type ReactNode } from "react";
import { PieChart, Save, UserRound } from "lucide-react";
import type { ApiError, Portfolio, Profile, ProfilePatch, RiskPosture } from "../api/schemas.js";
import { PageHead, Problem, Segmented } from "../components/controls.js";
import { Link } from "../components/shell.js";
import { Badge, Button, Empty, Failure, Loading, Signed, Stale } from "../components/ui.js";
import { formatUsdText } from "../domain/format.js";
import { useSaveProfile } from "../hooks/actions.js";
import { usePortfolio, useProfile, usePrograms } from "../hooks/queries.js";

// Portfolio and profile (SPEC.md "Profiles and portfolio"): one read of the user's own stored
// records, and the private preferences they edit. USD and SOL sit in separate sections; the
// page never calls a venue, moves money or combines currencies.

const RISK_OPTIONS: readonly { value: RiskPosture; label: string }[] = [
  { value: "conservative", label: "Conservative" },
  { value: "balanced", label: "Balanced" },
  { value: "aggressive", label: "Aggressive" },
];
const ZONES: readonly string[] = ["UTC", ...Intl.supportedValuesOf("timeZone")];
const MODE: Readonly<Record<string, string>> = { paper: "Paper", sandbox: "Sandbox", live: "Live" };
const STATUS: Readonly<Record<string, string>> = { active: "Active", stopping: "Stopping", stopped: "Stopped", passed: "Passed", breached: "Breached" };

type UsdBucket = Portfolio["deployments"]["by_mode"]["paper"];
type SolBucket = Portfolio["hunts"]["by_mode"]["paper"];

export function PortfolioPage(): ReactNode {
  const portfolio = usePortfolio("all");
  return (
    <div className="screen">
      <PageHead title="Portfolio">Your paper, sandbox and live records as each run last wrote them. Nothing here converts currencies, calls a venue or moves money.</PageHead>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          {portfolio.state === "loading" ? <Loading label="Loading your portfolio" rows={5} /> : null}
          {portfolio.state === "error" ? <Failure what="Your portfolio" error={portfolio.error} retry={portfolio.retry} /> : null}
          {portfolio.state === "ready" ? <PortfolioView data={portfolio.data} stale={portfolio.stale} refresh={portfolio.refresh} /> : null}
        </div>
        <aside className="min-w-0 space-y-6">
          <ProfileCard />
        </aside>
      </div>
    </div>
  );
}

function UsdMode(props: { label: string; bucket: UsdBucket }): ReactNode {
  const { bucket } = props;
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-body font-semibold">{props.label}</h3>
        <Badge tone={bucket.running > 0 ? "accent" : "neutral"}>{bucket.running > 0 ? `${String(bucket.running)} running` : bucket.count === 0 ? "None" : "Idle"}</Badge>
      </div>
      <dl className="mt-3 space-y-1.5 text-small">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">Runs</dt>
          <dd className="num">{bucket.running} running of {bucket.count}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">Starting</dt>
          <dd className="num">{formatUsdText(bucket.starting_usd)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">Equity</dt>
          <dd className="num">{formatUsdText(bucket.equity_usd)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">P&amp;L (USDC)</dt>
          <dd><Signed value={bucket.pnl_usd} /></dd>
        </div>
      </dl>
    </div>
  );
}

function SolMode(props: { label: string; bucket: SolBucket }): ReactNode {
  const { bucket } = props;
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-body font-semibold">{props.label}</h3>
        <Badge tone={bucket.running > 0 ? "accent" : "neutral"}>{bucket.running > 0 ? `${String(bucket.running)} running` : bucket.count === 0 ? "None" : "Idle"}</Badge>
      </div>
      <dl className="mt-3 space-y-1.5 text-small">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">Hunts</dt>
          <dd className="num">{bucket.running} running of {bucket.count}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">Starting</dt>
          <dd className="num">{bucket.starting_sol} SOL</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">Equity</dt>
          <dd className="num">{bucket.equity_sol} SOL</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-text-2">P&amp;L (SOL)</dt>
          <dd><Signed value={bucket.pnl_sol} /></dd>
        </div>
      </dl>
    </div>
  );
}

function PortfolioView(props: { data: Portfolio; stale?: ApiError | undefined; refresh: () => void }): ReactNode {
  const { data } = props;
  const empty = data.deployments.count === 0 && data.hunts.count === 0 && data.watchlist.total === 0 && data.connections.total === 0;
  if (empty)
    return (
      <div className="card">
        <Empty
          icon={PieChart}
          title="Nothing recorded yet"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button kind="primary" href="/app/playbooks">
                Choose a strategy
              </Button>
              <Button href="/app/venues">See venues</Button>
            </div>
          }
        >
          Start a paper strategy or a token hunt and its recorded figures will show here. Connections and watchlist counts appear too.
        </Empty>
      </div>
    );
  const ds = data.deployments.by_status;
  const hs = data.hunts.by_status;
  return (
    <div className="space-y-6">
      <Stale error={props.stale} />

      <section aria-labelledby="pf-usd-h" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pf-usd-h" className="text-large font-semibold">Deployments <span className="text-small font-normal text-text-2">in USDC</span></h2>
          <p className="text-note text-text-2">Active {ds.active} · Stopping {ds.stopping} · Stopped {ds.stopped} · Passed {ds.passed} · Breached {ds.breached}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <UsdMode label="Paper" bucket={data.deployments.by_mode.paper} />
          <UsdMode label="Sandbox" bucket={data.deployments.by_mode.sandbox} />
          <UsdMode label="Live" bucket={data.deployments.by_mode.live} />
        </div>
        {data.deployments.items.length === 0 ? (
          <p className="text-small text-text-2">No deployments yet.</p>
        ) : (
          <ul className="card divide-y divide-border" aria-label="Deployments">
            {data.deployments.items.map((d) => (
              <li key={d.id} className="grid gap-1.5 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <Link to={`/app/desk/${d.id}`} className="font-medium hover:underline">
                    {d.name}
                  </Link>
                  <div className="text-note text-text-2">
                    {d.symbol === "" ? "—" : d.symbol} · {MODE[d.mode] ?? d.mode} · {STATUS[d.status] ?? d.status}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-small num">
                  <span className="text-text-2">Equity {formatUsdText(d.equity_usd)}</span>
                  <Signed value={d.pnl_usd} />
                  <span className="text-note text-text-2">USDC</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="pf-sol-h" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pf-sol-h" className="text-large font-semibold">Token hunts <span className="text-small font-normal text-text-2">in SOL</span></h2>
          <p className="text-note text-text-2">Active {hs.active} · Stopping {hs.stopping} · Stopped {hs.stopped}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SolMode label="Paper" bucket={data.hunts.by_mode.paper} />
          <SolMode label="Live" bucket={data.hunts.by_mode.live} />
        </div>
        {data.hunts.items.length === 0 ? (
          <p className="text-small text-text-2">No token hunts yet.</p>
        ) : (
          <ul className="card divide-y divide-border" aria-label="Token hunts">
            {data.hunts.items.map((h) => (
              <li key={h.id} className="grid gap-1.5 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <Link to={`/app/playbooks/${h.id}`} className="font-medium hover:underline">
                    {h.name}
                  </Link>
                  <div className="text-note text-text-2">
                    {MODE[h.mode] ?? h.mode} · {STATUS[h.status] ?? h.status}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-small num">
                  <span className="text-text-2">Equity {h.equity_sol} SOL</span>
                  <Signed value={h.pnl_sol} />
                  <span className="text-note text-text-2">SOL</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="pf-counts-h" className="space-y-3">
        <h2 id="pf-counts-h" className="text-large font-semibold">Lists and connections</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="card p-4">
            <h3 className="text-body font-semibold">Watchlist</h3>
            <p className="mt-1 text-small text-text-2">{data.watchlist.total} tracked: {data.watchlist.perps} perps and {data.watchlist.tokens} tokens.</p>
            <Link to="/app/markets" className="mt-2 inline-block text-small link-accent">
              Open markets
            </Link>
          </div>
          <div className="card p-4">
            <h3 className="text-body font-semibold">Venue connections</h3>
            <p className="mt-1 text-small text-text-2">{data.connections.total} connected: {data.connections.sandbox} sandbox and {data.connections.live} live. Counts only; no account, key or label is shown.</p>
            <Link to="/app/venues" className="mt-2 inline-block text-small link-accent">
              Manage venues
            </Link>
          </div>
        </div>
      </section>

      <p className="text-note text-text-2">{data.note}</p>
    </div>
  );
}

function ProfileCard(): ReactNode {
  const profile = useProfile("me");
  const programs = usePrograms("all");
  if (profile.state === "loading")
    return (
      <section className="card" aria-label="Profile">
        <Loading label="Loading your profile" rows={4} />
      </section>
    );
  if (profile.state === "error") return <Failure what="Your profile" error={profile.error} retry={profile.retry} />;
  const known = programs.state === "ready" ? programs.data.programs.map((p) => ({ id: p.id, name: p.name })) : [];
  return <ProfileForm key={String(profile.data.updated_at ?? "defaults")} initial={profile.data} programs={known} refresh={profile.refresh} />;
}

function ProfileForm(props: { initial: Profile; programs: readonly { id: string; name: string }[]; refresh: () => void }): ReactNode {
  const { initial } = props;
  const save = useSaveProfile(props.refresh);
  const [name, setName] = useState(initial.display_name);
  const [timezone, setTimezone] = useState(initial.timezone);
  const [risk, setRisk] = useState<RiskPosture>(initial.risk_posture);
  const [program, setProgram] = useState(initial.default_program);
  const zones = ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES];
  const programKnown = props.programs.some((p) => p.id === program);
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const patch: ProfilePatch = { display_name: name, timezone, risk_posture: risk, default_program: program };
    void save.run(patch);
  };
  const saved = initial.updated_at === null ? "Using the defaults; nothing has been saved yet." : `Saved ${new Date(initial.updated_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC.`;
  return (
    <section className="card p-4" aria-labelledby="profile-h">
      <div className="flex items-center gap-2">
        <UserRound aria-hidden size={18} strokeWidth={1.75} className="text-text-2" />
        <h2 id="profile-h" className="text-large font-semibold">Profile</h2>
      </div>
      <p className="mt-1 text-small text-text-2">Private to you. Changes are preferences only: no keys or credentials are stored, and no guardrail or trade changes.</p>
      <form className="mt-4 space-y-4" onSubmit={submit}>
        <label className="block">
          <span className="mb-1 block text-small font-medium">Display name</span>
          <input id="pf-name" className="field" type="text" maxLength={60} autoComplete="nickname" placeholder="How Cognis greets you" value={name} onChange={(e) => setName(e.target.value)} />
          <span className="mt-1 block text-note text-text-2">Trimmed, up to 60 characters, no control characters.</span>
        </label>
        <label className="block">
          <span className="mb-1 block text-small font-medium">Time zone</span>
          <select id="pf-timezone" className="field" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span className="mb-1 block text-small font-medium">Risk posture</span>
          <Segmented label="Risk posture" value={risk} options={RISK_OPTIONS} change={setRisk} />
          <span className="mt-1 block text-note text-text-2">Descriptive only. It does not change any guardrails or trades.</span>
        </div>
        <label className="block">
          <span className="mb-1 block text-small font-medium">Default program</span>
          <select id="pf-program" className="field" value={program} onChange={(e) => setProgram(e.target.value)}>
            {programKnown ? null : <option value={program}>{program}</option>}
            {props.programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-note text-text-2">{saved}</p>
          <Button kind="primary" type="submit" icon={Save} busy={save.busy}>
            {save.busy ? "Saving" : "Save profile"}
          </Button>
        </div>
        <Problem error={save.error} />
      </form>
    </section>
  );
}
