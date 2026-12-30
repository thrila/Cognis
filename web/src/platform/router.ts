// The browser's address bar as a small store, for the public pages and the workspace alike. The
// Worker answers every path that is not a file with the app's shell (src/platform/pages.ts), so deep
// links work.

export interface Location {
  readonly path: string;
  readonly search: string;
  readonly hash: string;
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** No address bar: the public pages are being drawn at build time (src/draw). */
const DRAWING = typeof window === "undefined";
const read = (): Location => ({ path: window.location.pathname, search: window.location.search, hash: window.location.hash });

let current: Location = DRAWING ? { path: "/", search: "", hash: "" } : read();

const emit = (): void => {
  current = read();
  for (const l of listeners) l();
};

if (!DRAWING) window.addEventListener("popstate", emit);

const inApp = (path: string): boolean => path === "/app" || path.startsWith("/app/");

export const router = {
  get: (): Location => current,
  subscribe: (l: Listener): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  go(to: string, opts: { replace?: boolean } = {}): void {
    if (to === `${current.path}${current.search}${current.hash}`) return;
    const app = inApp(to.split(/[?#]/)[0] ?? "");
    const move = (): void => {
      if (opts.replace === true) window.history.replaceState(null, "", to);
      else window.history.pushState(null, "", to);
      emit();
      // A public page scrolls once it is on screen (ScrollManager).
      if (app) window.scrollTo({ top: 0 });
    };
    // Between two screens the browser fades from one to the other; without that, or for someone
    // who asked for less motion, it is a plain change.
    const calm = document.visibilityState !== "visible" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!app || !inApp(current.path) || calm || !("startViewTransition" in document) || to.split("?")[0] === current.path) return move();
    // A second move while one is fading ends the first; that is not an error to report.
    document.startViewTransition(move).ready.catch(() => undefined);
  },
  /** Writes the address without moving: the page is already showing what it says. */
  note(to: string): void {
    window.history.replaceState(window.history.state, "", to);
  },
  /** The page to draw at build time, when there is no address bar. */
  draw(path: string): void {
    if (DRAWING) current = { path, search: "", hash: "" };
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
    if (seg.startsWith(":")) {
      const value = decoded(actual);
      if (value === null) return null;
      params[seg.slice(1)] = value;
    } else if (seg !== actual) return null;
  }
  return params;
}

/** Null for an address nobody can have meant ("/u/%"): it is a page that is not there, not a crash. */
function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}
