// The browser's address bar as a small store for the workspace (/app). The public pages use
// react-router; App.tsx hands this store react-router's navigate and tells it when the address
// changes, so both always agree on where the browser is. The Worker answers every unknown path
// with index.html (single-page application), so deep links work.

export interface Location {
  readonly path: string;
  readonly search: string;
}

type Listener = () => void;
const listeners = new Set<Listener>();

let current: Location = { path: window.location.pathname, search: window.location.search };

const emit = (): void => {
  current = { path: window.location.pathname, search: window.location.search };
  for (const l of listeners) l();
};

window.addEventListener("popstate", emit);

type Navigator = (to: string, replace: boolean) => void;
let navigator: Navigator | null = null;

export const router = {
  get: (): Location => current,
  subscribe: (l: Listener): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  go(to: string, opts: { replace?: boolean } = {}): void {
    if (to === `${current.path}${current.search}`) return;
    const replace = opts.replace === true;
    const move = (): void => {
      if (navigator !== null) navigator(to, replace);
      else if (replace) window.history.replaceState(null, "", to);
      else window.history.pushState(null, "", to);
      emit();
      window.scrollTo({ top: 0 });
    };
    // Between two screens the browser fades from one to the other; without that, or for someone
    // who asked for less motion, it is a plain change.
    const calm = document.visibilityState !== "visible" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (calm || !("startViewTransition" in document) || to.split("?")[0] === current.path) return move();
    // A second move while one is fading ends the first; that is not an error to report.
    document.startViewTransition(move).ready.catch(() => undefined);
  },
  /** Writes the address without moving: the page is already showing what it says. */
  note(to: string): void {
    window.history.replaceState(window.history.state, "", to);
  },
  /** Navigation goes through react-router from now on, so its routes see every change. */
  bind(n: Navigator): void {
    navigator = n;
  },
  /** The address changed outside this store (a react-router link, or back/forward). */
  sync(): void {
    if (window.location.pathname !== current.path || window.location.search !== current.search) emit();
  },
};

/** Matches "/app/runs/:id" against a path; null when it does not match. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (const [i, seg] of p.entries()) {
    const actual = s[i] ?? "";
    if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(actual);
    else if (seg !== actual) return null;
  }
  return params;
}
