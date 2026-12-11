import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Activity, Columns, Cpu, Droplet, GitBranch, LogOut, Monitor, Moon, Sidebar, Sun, Zap, type LucideIcon } from "lucide-react";
import { applyTheme, loadTheme, type ThemeChoice } from "../platform/theme.js";
import { router } from "../platform/router.js";
import { Button, cx, IconButton, SimulatedBadge } from "./ui.js";

// The workspace shell (docs/ui-spec.md "App shell and navigation"): a 48 px top bar, the
// navigation on the left, the canvas in the middle, the inspector on the right. Shift + \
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

/** In the spec's order (ui-spec "App shell": Pools, Tapes, Scenarios, Strategies, Runs), then
 * Compare. "Connect agent" lives in the top bar; the nav repeats it only on narrow screens,
 * where the top bar has no room for it. */
export const NAV: readonly { to: string; label: string; icon: LucideIcon; narrowOnly?: boolean }[] = [
  { to: "/app/pools", label: "Pools & tapes", icon: Droplet },
  { to: "/app/scenarios", label: "Scenarios", icon: Zap },
  { to: "/app/strategies", label: "Strategies", icon: GitBranch },
  { to: "/app/runs", label: "Runs", icon: Activity },
  { to: "/app/compare", label: "Compare", icon: Columns },
  { to: "/app/connect", label: "Connect agent", icon: Cpu, narrowOnly: true },
];

export function Logo(props: { to?: string }): ReactNode {
  return (
    <Link to={props.to ?? "/"} className="inline-flex items-center gap-2 rounded-md font-semibold tracking-tight" label="Cognis home">
      <svg aria-hidden width="22" height="22" viewBox="0 0 32 32">
        <rect width="32" height="32" rx="8" fill="var(--accent)" />
        <path d="M9 21.5 14 15l4 3.5 5-8" fill="none" stroke="var(--accent-text)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="text-[15px]">Cognis</span>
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
          <a className="text-accent underline-offset-2 hover:underline" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
            Coingecko API
          </a>
        </span>
        <span>Simulated results on recorded market data. No real funds move. Run proofs are on Solana devnet.</span>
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
        <Logo to="/app/runs" />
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
            <Button kind="secondary" icon={Cpu} href="/app/connect">
              Connect agent
            </Button>
          </span>
          <SimulatedBadge />
          <ThemeSwitch />
          <IconButton icon={Sidebar} label={minimized ? "Show panels" : "Hide panels"} shortcut="Shift+\" pressed={minimized} onClick={() => setMinimized((m) => !m)} />
          <IconButton icon={LogOut} label="Sign out" onClick={props.onSignOut} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {minimized ? null : (
          <nav aria-label="Workspace" className="shrink-0 border-b border-border bg-surface lg:w-[260px] lg:border-r lg:border-b-0">
            <ul className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible">
              {NAV.map((n) => {
                const Icon = n.icon;
                const on = props.path === n.to || props.path.startsWith(`${n.to}/`);
                return (
                  <li key={n.to} className={n.narrowOnly === true ? "sm:hidden" : undefined}>
                    <Link
                      to={n.to}
                      current={on}
                      className={cx(
                        "flex h-9 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-[14px] transition-colors duration-150",
                        on ? "bg-accent/12 font-medium text-accent" : "text-text hover:bg-text/6",
                      )}
                    >
                      <Icon aria-hidden size={16} strokeWidth={1.75} />
                      {n.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}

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
    </div>
  );
}
