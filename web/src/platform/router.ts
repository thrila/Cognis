// The browser's address bar as a small store: the History API, nothing else. The Worker
// answers every unknown path with index.html (single-page-application), so deep links work.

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

export const router = {
  get: (): Location => current,
  subscribe: (l: Listener): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  go(to: string, opts: { replace?: boolean } = {}): void {
    if (to === `${current.path}${current.search}`) return;
    if (opts.replace === true) window.history.replaceState(null, "", to);
    else window.history.pushState(null, "", to);
    emit();
    window.scrollTo({ top: 0 });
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
