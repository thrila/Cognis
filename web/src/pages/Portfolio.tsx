import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Globe, ImagePlus, Lock, PieChart } from "lucide-react";
import type { Portfolio, Profile, RiskPosture, Visibility } from "../api/schemas.js";
import { Problem, Segmented } from "../components/controls.js";
import { ExposurePanel } from "./HedgePanel.js";
import { Avatar, Books } from "../components/profile.js";
import { Link } from "../components/shell.js";
import { Button, Empty, Failure, Skeleton, Stale } from "../components/ui.js";
import { CopyButton } from "../components/ui/CopyButton.js";
import { booksOf } from "../domain/profile.js";
import { usePicture, usePublish, useSaveProfile } from "../hooks/actions.js";
import { usePolling } from "../hooks/data.js";
import { useCurves, useMyPicture, usePortfolio, useProfile, usePrograms } from "../hooks/queries.js";

// The person's own page (SPEC.md "Profiles and portfolio"): who they are, whether others can see
// it, and what every run has made. Paper, sandbox and live, USD and SOL, are never added together.

const RISK: readonly { value: RiskPosture; label: string }[] = [
  { value: "conservative", label: "Careful" },
  { value: "balanced", label: "Balanced" },
  { value: "aggressive", label: "Bold" },
];
const ZONES: readonly string[] = ["UTC", ...Intl.supportedValuesOf("timeZone")];
const SEEN: readonly { value: Visibility; label: string }[] = [
  { value: "private", label: "Private" },
  { value: "public", label: "Public" },
];

export function PortfolioPage(): ReactNode {
  const profile = useProfile("me");
  const portfolio = usePortfolio("all");
  const curves = useCurves("all");
  const busy = portfolio.state === "ready" && portfolio.data.deployments.running + portfolio.data.hunts.running > 0;
  usePolling(portfolio, busy, 15_000);
  usePolling(curves, busy, 60_000);
  if (profile.state === "loading" || portfolio.state === "loading") return <Waiting />;
  if (profile.state === "error") return <Failure what="Your profile" error={profile.error} retry={profile.retry} />;
  if (portfolio.state === "error") return <Failure what="Your runs" error={portfolio.error} retry={portfolio.retry} />;
  const books = booksOf(portfolio.data, curves.state === "ready" ? curves.data : null);
  return (
    <div className="screen">
      <Who profile={profile.data} refresh={profile.refresh} />
      <Stale error={portfolio.stale ?? profile.stale} />
      {books.length === 0 ? (
        <div className="card">
          <Empty icon={PieChart} title="Your results start here" action={<Button kind="primary" href="/app/playbooks/new">New strategy</Button>}>
            Run a strategy on paper and its line is drawn here.
          </Empty>
        </div>
      ) : (
        <Books books={books} />
      )}
      {portfolio.data.deployments.count === 0 ? null : <ExposurePanel />}
      <Also data={portfolio.data} />
    </div>
  );
}

function Waiting(): ReactNode {
  return (
    <div className="screen" role="status">
      <span className="sr-only">Loading your profile</span>
      <Skeleton className="h-24 w-96 max-w-full" />
      <Skeleton className="h-96 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

function Who(props: { profile: Profile; refresh: () => void }): ReactNode {
  const { profile: p, refresh } = props;
  const [sheet, setSheet] = useState<"edit" | "publish" | null>(null);
  const hide = usePublish(refresh);
  const picture = useMyPicture(p.picture_at === null ? null : String(p.picture_at));
  const src = p.picture_at !== null && picture.state === "ready" && picture.data.picture !== null ? `data:image/jpeg;base64,${picture.data.picture}` : null;
  const name = p.display_name === "" ? (p.handle ?? "Your profile") : p.display_name;
  const at = p.handle === null ? null : `${window.location.origin}/u/${p.handle}`;
  const change = (to: Visibility): void => {
    if (to === p.visibility) return;
    if (to === "public") setSheet("publish");
    else void hide.run("private");
  };
  return (
    <header className="who">
      <div className="who-id">
        <button type="button" className="rounded-panel" aria-label="Change your picture" onClick={() => setSheet("edit")}>
          <Avatar src={src} seed={p.handle ?? p.display_name} size={104} />
        </button>
        <div className="min-w-0">
          <h1 className="display">{name}</h1>
          {p.handle === null ? null : <p className="mt-1 text-lead text-text-2">@{p.handle}</p>}
          {p.bio === "" ? null : <p className="mt-2 max-w-lg text-lead">{p.bio}</p>}
          <div className="mt-3">
            <Button onClick={() => setSheet("edit")}>Edit profile</Button>
          </div>
        </div>
      </div>
      <div className="who-share">
        <Segmented label="Who can see this page" value={p.visibility} options={SEEN} change={change} />
        {p.visibility === "public" && at !== null ? (
          <span className="flex items-center gap-2">
            <a href={at} target="_blank" rel="noreferrer" className="link-accent">
              {at.replace(/^https?:\/\//, "")}
            </a>
            <CopyButton value={at} label="Copy link" />
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <Lock aria-hidden size={14} /> Only you can see this
          </span>
        )}
        <Problem error={hide.error} />
      </div>
      {sheet === "edit" ? <EditSheet profile={p} src={src} refresh={refresh} close={() => setSheet(null)} /> : null}
      {sheet === "publish" ? <PublishSheet profile={p} refresh={refresh} close={() => setSheet(null)} /> : null}
    </header>
  );
}

/** A sheet over the page: Escape, the close button and its own success all end it. */
function Sheet(props: { title: string; close: () => void; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDialogElement | null>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (d !== null && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="sheet" aria-labelledby={id} onClose={props.close}>
      <h2 id={id} className="display">
        {props.title}
      </h2>
      {props.children}
    </dialog>
  );
}

function HandleField(props: { value: string; change: (v: string) => void; focus?: boolean }): ReactNode {
  return (
    <label className="block">
      <span className="mb-1 block font-medium">Handle</span>
      <span className="handle-field block">
        <span aria-hidden>@</span>
        <input className="field" type="text" required={props.focus === true} autoFocus={props.focus === true} maxLength={20} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="yourname" value={props.value} onChange={(e) => props.change(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} />
      </span>
    </label>
  );
}

function EditSheet(props: { profile: Profile; src: string | null; refresh: () => void; close: () => void }): ReactNode {
  const { profile: p, refresh, close } = props;
  const programs = usePrograms("all");
  const known = programs.state === "ready" ? programs.data.programs : [];
  const [name, setName] = useState(p.display_name);
  const [handle, setHandle] = useState(p.handle ?? "");
  const [bio, setBio] = useState(p.bio);
  const [timezone, setTimezone] = useState(p.timezone);
  const [risk, setRisk] = useState<RiskPosture>(p.risk_posture);
  const [program, setProgram] = useState(p.default_program);
  const save = useSaveProfile(() => {
    refresh();
    close();
  });
  const picture = usePicture(refresh);
  const file = useRef<HTMLInputElement | null>(null);
  const zones = ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES];
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    void save.run({ display_name: name, bio, timezone, risk_posture: risk, default_program: program, ...(handle === "" || handle === p.handle ? {} : { handle }) });
  };
  return (
    <Sheet title="Edit profile" close={close}>
      <form className="mt-5 grid gap-4" onSubmit={submit}>
        <div className="flex items-center gap-4">
          <Avatar src={props.src} seed={p.handle ?? p.display_name} size={80} />
          <div className="flex flex-wrap gap-2">
            <Button icon={ImagePlus} busy={picture.busy} onClick={() => file.current?.click()}>
              {props.src === null ? "Add a picture" : "Change"}
            </Button>
            {props.src === null ? null : (
              <Button kind="ghost" onClick={() => void picture.run(null)}>
                Remove
              </Button>
            )}
          </div>
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-label="Picture file"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = "";
              if (chosen !== undefined) void picture.run(chosen);
            }}
          />
        </div>
        <Problem error={picture.error} />
        <label className="block">
          <span className="mb-1 block font-medium">Name</span>
          <input className="field" type="text" maxLength={60} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <HandleField value={handle} change={setHandle} />
        <label className="block">
          <span className="mb-1 block font-medium">Bio</span>
          <textarea className="field" maxLength={160} value={bio} onChange={(e) => setBio(e.target.value.replace(/\s*\n\s*/g, " "))} />
        </label>
        <details>
          <summary className="cursor-pointer text-text-2">Preferences, always private</summary>
          <div className="mt-4 grid gap-4">
            <label className="block">
              <span className="mb-1 block font-medium">Time zone</span>
              <select className="field" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="mb-1 block font-medium">Risk</span>
              <Segmented label="Risk" value={risk} options={RISK} change={setRisk} />
            </div>
            <label className="block">
              <span className="mb-1 block font-medium">Challenge you start with</span>
              <select className="field" value={program} onChange={(e) => setProgram(e.target.value)}>
                {known.some((x) => x.id === program) ? null : <option value={program}>{program}</option>}
                {known.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
        <Problem error={save.error} />
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={close}>
            Cancel
          </Button>
          <Button kind="primary" type="submit" busy={save.busy}>
            Save
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function PublishSheet(props: { profile: Profile; refresh: () => void; close: () => void }): ReactNode {
  const { profile: p, refresh, close } = props;
  const [handle, setHandle] = useState(p.handle ?? "");
  const publish = usePublish(() => {
    refresh();
    close();
  });
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    void publish.run("public", handle === p.handle ? undefined : handle);
  };
  return (
    <Sheet title="Make your profile public" close={close}>
      <form className="mt-4 grid gap-4" onSubmit={submit}>
        <dl className="grid gap-3">
          <div>
            <dt className="font-medium">Anyone will see</dt>
            <dd className="text-text-2">Your picture, name, handle and bio, and your paper runs by name with their results.</dd>
          </div>
          <div>
            <dt className="font-medium">No one will see</dt>
            <dd className="text-text-2">Live and sandbox runs, your rules, open positions, venue accounts and how you sign in.</dd>
          </div>
        </dl>
        {p.handle === null ? <HandleField value={handle} change={setHandle} focus /> : null}
        <Problem error={publish.error} />
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={close}>
            Cancel
          </Button>
          <Button kind="primary" type="submit" icon={Globe} busy={publish.busy}>
            Make it public
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function Also(props: { data: Portfolio }): ReactNode {
  const { watchlist: w, connections: c } = props.data;
  return (
    <section aria-label="Lists and accounts" className="grid gap-4 sm:grid-cols-2">
      <Link to="/app/markets" className="glass-card">
        <span className="text-text-2">Watchlist</span>
        <span className="display num mt-1 block text-figure leading-none">{w.total}</span>
      </Link>
      <Link to="/app/venues" className="glass-card">
        <span className="text-text-2">Venue accounts</span>
        <span className="display num mt-1 block text-figure leading-none">{c.total}</span>
      </Link>
    </section>
  );
}
