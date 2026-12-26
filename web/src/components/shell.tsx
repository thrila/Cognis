import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Activity, ChevronDown, Columns, Cpu, Crosshair, Database, Droplet, Ellipsis, GitBranch, House, Landmark, LogOut, type LucideIcon, Monitor, Moon, Route, Sidebar, Sun, Trophy, Umbrella, Zap } from "lucide-react";
import { applyTheme, loadTheme, type ThemeChoice } from "../platform/theme.js";
import { router } from "../platform/router.js";
import { Button, cx, IconButton } from "./ui.js";

// The workspace shell (docs/ui-spec.md "App shell and navigation"): a 48 px top bar, the
// navigation on the left (along the bottom on a phone), the canvas in the middle, the inspector on the right. Shift + \
// hides both side panels. Every page ends with the CoinGecko credit.

/** An in-app link: a real <a href> (so it opens in a new tab), routed without a reload. */
export function Link(props: { to: string; className?: string; children: ReactNode; current?: boolean; label?: string }): ReactNode {
  const onClick = (e: MouseEvent<HTMLAnchorElement>): void => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    router.go(props.to);
  };
  return (
    <a href={props.to} onClick={onClick} className={props.className} aria-current={props.current === true ? "page" : undefined} aria-label={props.label}>
      {props.children}
    </a>
  );
}

interface Place {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
}
/** Where the work happens. Five places, and the same five on a phone but for the last. */
export const NAV: readonly Place[] = [
  { to: "/app/desk", label: "Home", icon: House },
  { to: "/app/playbooks", label: "Strategies", icon: Route },
  { to: "/app/hunts", label: "Pump.fun", icon: Crosshair },
  { to: "/app/venues", label: "Venues", icon: Landmark },
  { to: "/app/leaderboard", label: "Leaderboard", icon: Trophy },
];
/** Used now and then: behind "More", so the five stay easy to find. */
export const MORE: readonly { group: string; items: readonly Place[] }[] = [
  {
    group: "Tools",
    items: [
      { to: "/app/baskets", label: "Baskets", icon: Umbrella },
      { to: "/app/data", label: "Market data", icon: Database },
      { to: "/app/connect", label: "Connect agent", icon: Cpu },
    ],
  },
  {
    group: "Stress lab",
    items: [
      { to: "/app/runs", label: "Runs", icon: Activity },
      { to: "/app/strategies", label: "Lab strategies", icon: GitBranch },
      { to: "/app/scenarios", label: "Scenarios", icon: Zap },
      { to: "/app/pools", label: "Pools & tapes", icon: Droplet },
      { to: "/app/compare", label: "Compare", icon: Columns },
    ],
  },
];
const here = (path: string, to: string): boolean => path === to || path.startsWith(`${to}/`);

function NavLink(props: { place: Place; path: string }): ReactNode {
  const { place } = props;
  const Icon = place.icon;
  const on = here(props.path, place.to);
  return (
    <Link to={place.to} current={on} className={cx("flex h-9 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-[14px] transition-colors duration-150", on ? "nav-on font-medium text-text" : "text-text-2 hover:bg-text/6 hover:text-text")}>
      <Icon aria-hidden size={16} strokeWidth={1.75} />
      {place.label}
    </Link>
  );
}

function MoreList(props: { path: string }): ReactNode {
  return MORE.map((g) => (
    <div key={g.group}>
      <p className="px-2.5 pb-1 pt-3 text-[12px] text-text-2">{g.group}</p>
      <ul aria-label={g.group} className="grid gap-0.5">
        {g.items.map((n) => (
          <li key={n.to}>
            <NavLink place={n} path={props.path} />
          </li>
        ))}
      </ul>
    </div>
  ));
}

/** The desktop's side of the navigation. "More" opens by itself on one of its own pages. */
function SideNav(props: { path: string }): ReactNode {
  const inMore = MORE.some((g) => g.items.some((n) => here(props.path, n.to)));
  const [open, setOpen] = useState(inMore);
  return (
    <nav aria-label="Workspace" className="hidden w-[208px] shrink-0 border-r border-border bg-surface lg:block">
      <div className="sticky top-12 grid gap-0.5 p-3">
        <ul className="grid gap-0.5">
          {NAV.map((n) => (
            <li key={n.to}>
              <NavLink place={n} path={props.path} />
            </li>
          ))}
        </ul>
        <button type="button" aria-expanded={open || inMore} onClick={() => setOpen((o) => !o)} className="mt-3 flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-text-2 hover:bg-text/6 hover:text-text">
          <ChevronDown aria-hidden size={16} strokeWidth={1.75} className={cx("transition-transform duration-150", !(open || inMore) && "-rotate-90")} />
          More
        </button>
        {open || inMore ? <MoreList path={props.path} /> : null}
      </div>
    </nav>
  );
}

function TabBar(props: { path: string }): ReactNode {
  const inMore = ![...NAV.slice(0, 4)].some((n) => here(props.path, n.to));
  return (
    <>
      <nav aria-label="Workspace" className="tabbar">
        {NAV.slice(0, 4).map((n) => {
          const Icon = n.icon;
          return (
            <Link key={n.to} to={n.to} current={here(props.path, n.to)}>
              <Icon aria-hidden size={20} strokeWidth={1.75} />
              {n.label}
            </Link>
          );
        })}
        <button type="button" popoverTarget="more-menu" aria-current={inMore ? "page" : undefined}>
          <Ellipsis aria-hidden size={20} strokeWidth={1.75} />
          More
        </button>
      </nav>
      <div id="more-menu" popover="auto" key={props.path} className="more-menu">
        <ul>
          {NAV.slice(4).map((n) => (
            <li key={n.to}>
              <NavLink place={n} path={props.path} />
            </li>
          ))}
        </ul>
        <MoreList path={props.path} />
      </div>
    </>
  );
}

export function Logo(props: { to?: string }): ReactNode {
  return (
    <Link to={props.to ?? "/"} className="inline-flex items-center gap-2 rounded-md font-semibold tracking-tight" label="Cognis home">
      {/* The mark follows the theme: --logo-mark in styles.css (web/scripts/brand.py makes both). */}
      <span aria-hidden className="inline-block size-[22px] bg-contain bg-center bg-no-repeat" style={{ backgroundImage: "var(--logo-mark)" }} />
      <span className="display text-[17px]">Cognis</span>
    </Link>
  );
}

const THEMES: readonly { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
];

/** Apple-style segmented control for the theme: three equal icon segments, one radio group. */
export function ThemeSwitch(): ReactNode {
  const [choice, setChoice] = useState<ThemeChoice>(loadTheme);
  useEffect(() => applyTheme(choice), [choice]);
  return (
    <div role="radiogroup" aria-label="Appearance" className="inline-flex h-8 items-center rounded-full bg-text/8 p-0.5">
      {THEMES.map((t) => {
        const Icon = t.icon;
        const on = choice === t.value;
        return (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={t.label}
            title={t.label}
            onClick={() => setChoice(t.value)}
            className={cx("inline-flex h-7 w-8 items-center justify-center rounded-full transition-colors duration-150", on ? "bg-surface text-text shadow-sm" : "text-text-2 hover:text-text")}
          >
            <Icon aria-hidden size={15} strokeWidth={1.75} />
          </button>
        );
      })}
    </div>
  );
}

export function Footer(props: { wide?: boolean }): ReactNode {
  return (
    <footer className={cx("border-t border-border text-[12px] leading-4 text-text-2", props.wide === true ? "px-6 py-10" : "px-4 py-3")}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <span>
          Data by{" "}
          <a className="text-accent-text underline-offset-2 hover:underline" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
            Coingecko API
          </a>
        </span>
        <span>Backtests, paper and stress runs are simulated. Live evaluations trade a challenge you bought.</span>
      </div>
    </footer>
  );
}

export function Shell(props: { path: string; crumbs: readonly string[]; inspector?: ReactNode; toolbar?: ReactNode; children: ReactNode; onSignOut: () => void }): ReactNode {
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (e.shiftKey && (e.key === "\\" || e.key === "|") && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setMinimized((m) => !m);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex min-h-full flex-col">
      <a className="skip-link" href="#canvas">
        Skip to content
      </a>
      <header className="glass sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-border px-3 shadow-none">
        <Logo to="/app/desk" />
        <nav aria-label="Breadcrumb" className="hidden min-w-0 flex-1 md:block">
          <ol className="flex min-w-0 items-center gap-1.5 text-[13px] text-text-2">
            {props.crumbs.map((c, i) => (
              <li key={i} className="flex min-w-0 items-center gap-1.5">
                {i > 0 ? <span aria-hidden>/</span> : null}
                <span className={cx("truncate", i === props.crumbs.length - 1 && "font-medium text-text")} aria-current={i === props.crumbs.length - 1 ? "page" : undefined}>
                  {c}
                </span>
              </li>
            ))}
          </ol>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden sm:inline-flex">
            <Button kind="ghost" icon={Cpu} href="/app/connect">
              Connect agent
            </Button>
          </span>
          <ThemeSwitch />
          {props.inspector === undefined ? null : <IconButton icon={Sidebar} label={minimized ? "Show panels" : "Hide panels"} shortcut="Shift+\" pressed={minimized} onClick={() => setMinimized((m) => !m)} />}
          <IconButton icon={LogOut} label="Sign out" onClick={props.onSignOut} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {minimized && props.inspector !== undefined ? null : <SideNav path={props.path} />}

        <main id="canvas" tabIndex={-1} className="relative min-w-0 flex-1 outline-none">
          {props.children}
          {props.toolbar === undefined ? null : <div className="pointer-events-none sticky bottom-4 z-20 flex justify-center px-3 pb-1">{props.toolbar}</div>}
        </main>

        {props.inspector === undefined || minimized ? null : (
          <aside aria-label="Inspector" className="shrink-0 border-t border-border bg-surface lg:w-[300px] lg:overflow-y-auto lg:border-t-0 lg:border-l">
            {props.inspector}
          </aside>
        )}
      </div>
      <Footer />
      <TabBar path={props.path} />
    </div>
  );
}
