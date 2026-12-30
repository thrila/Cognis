import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Bell, Bot, CandlestickChart, Ellipsis, House, Landmark, LogOut, type LucideIcon, Monitor, Moon, Plus, Route, Sidebar, Sun, Trophy, UserRound, WifiOff, Zap } from "lucide-react";
import { applyTheme, loadTheme, type ThemeChoice } from "../platform/theme.js";
import { router } from "../platform/router.js";
import { InstallApp } from "./install-app.js";
import { Button, cx, IconButton } from "./ui.js";

// The workspace shell (docs/ui-spec.md "App shell and navigation"): a 60 px top bar, the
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
/** Everywhere there is to go, in the order it is used. On a phone the rest are behind "More". */
export const NAV: readonly Place[] = [
  { to: "/app/desk", label: "Home", icon: House },
  { to: "/app/playbooks", label: "Strategies", icon: Route },
  { to: "/app/markets", label: "Markets", icon: CandlestickChart },
  { to: "/app/scenarios", label: "Scenarios", icon: Zap },
  { to: "/app/connect", label: "Agents", icon: Bot },
  { to: "/app/alerts", label: "Alerts", icon: Bell },
  { to: "/app/venues", label: "Venues", icon: Landmark },
  { to: "/app/leaderboard", label: "Leaderboard", icon: Trophy },
  { to: "/app/portfolio", label: "Profile", icon: UserRound },
];
const ON_PHONE = 4;
const here = (path: string, to: string): boolean => path === to || path.startsWith(`${to}/`);

function NavLink(props: { place: Place; path: string }): ReactNode {
  const { place } = props;
  const Icon = place.icon;
  const on = here(props.path, place.to);
  return (
    <Link to={place.to} current={on} className={cx("flex h-9 items-center gap-2.5 whitespace-nowrap rounded-item px-2.5 text-body transition-colors duration-(--dur-fast)", on ? "nav-on font-medium text-text" : "text-text-2 hover:bg-text/6 hover:text-text")}>
      <Icon aria-hidden size={16} strokeWidth={1.75} />
      {place.label}
    </Link>
  );
}

/** The desktop's side of the navigation: a narrow rail, so the work has the width. */
function SideNav(props: { path: string }): ReactNode {
  return (
    <nav aria-label="Workspace" className="rail">
      <div className="rail-in">
        {NAV.map((n) => {
          const Icon = n.icon;
          return (
            <Link key={n.to} to={n.to} current={here(props.path, n.to)}>
              <Icon aria-hidden size={20} strokeWidth={1.6} />
              {n.label}
            </Link>
          );
        })}
        <Link to="/app/playbooks/new" className="rail-new" label="New strategy">
          <Plus aria-hidden size={20} strokeWidth={1.8} />
          New
        </Link>
      </div>
    </nav>
  );
}

function TabBar(props: { path: string }): ReactNode {
  const inMore = NAV.slice(ON_PHONE).some((n) => here(props.path, n.to));
  return (
    <>
      <nav aria-label="Workspace" className="tabbar">
        {NAV.slice(0, ON_PHONE).map((n) => {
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
          {NAV.slice(ON_PHONE).map((n) => (
            <li key={n.to}>
              <NavLink place={n} path={props.path} />
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border px-2.5 pt-3 pb-1">
          <InstallApp variant="ghost" size="md" />
          <ThemeSwitch />
        </div>
      </div>
    </>
  );
}

export function Logo(props: { to?: string }): ReactNode {
  return (
    <Link to={props.to ?? "/"} className="logo" label="Cognis home">
      {/* The mark follows the theme: --logo-mark in styles.css (web/scripts/brand.py makes both). */}
      <span aria-hidden className="logo-mark" />
      <span className="logo-word">Cognis</span>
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
    <div role="radiogroup" aria-label="Appearance" className="inline-flex h-8 items-center rounded-button bg-text/8 p-0.5">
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
            className={cx("inline-flex h-7 w-8 items-center justify-center rounded-button transition-colors duration-(--dur-fast)", on ? "bg-surface text-text shadow-sm" : "text-text-2 hover:text-text")}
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
    <footer className={cx("border-t border-border text-small leading-4 text-text-2", props.wide === true ? "px-6 py-10" : "px-4 py-3")}>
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

export function Shell(props: { path: string; crumbs: readonly string[]; inspector?: ReactNode; toolbar?: ReactNode; children: ReactNode; unread: number; online: boolean; onSignOut: () => void }): ReactNode {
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
      <header className="glass app-head">
        <Logo to="/app/desk" />
        <nav aria-label="Breadcrumb" className="hidden min-w-0 flex-1 md:block">
          <ol className="flex min-w-0 items-center gap-1.5 text-note text-text-2">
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
          <span className="hidden lg:inline-flex">
            <InstallApp variant="ghost" size="md" />
          </span>
          <span className="hidden sm:inline-flex">
            <Button kind="ghost" icon={Bot} href="/app/connect">
              Connect agent
            </Button>
          </span>
          <Link to="/app/alerts" current={here(props.path, "/app/alerts")} className="bell" label={props.unread === 0 ? "Alerts" : `Alerts, ${String(props.unread)} unread`}>
            <Bell aria-hidden size={19} strokeWidth={1.75} />
            {props.unread === 0 ? null : <b className="num">{props.unread > 99 ? "99+" : props.unread}</b>}
          </Link>
          <span className="hidden sm:inline-flex">
            <ThemeSwitch />
          </span>
          {props.inspector === undefined ? null : <IconButton icon={Sidebar} label={minimized ? "Show panels" : "Hide panels"} shortcut="Shift+\" pressed={minimized} onClick={() => setMinimized((m) => !m)} />}
          <IconButton icon={LogOut} label="Sign out" onClick={props.onSignOut} />
        </div>
      </header>

      {props.online ? null : (
        <p role="status" className="offline-bar">
          <WifiOff aria-hidden size={16} /> You are offline. What you see is from before; nothing here is live.
        </p>
      )}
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
