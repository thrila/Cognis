// Visit counting (SPEC.md "Growth numbers"). One small request per page opened: the path, where this
// tab first came from and the kind of device. No cookie and no identifier (MN-GR-1), and nothing at
// all from a browser that asks not to be tracked (MN-GR-4). The first source is kept for the tab only.

export type Device = "phone" | "tablet" | "desktop";

export interface Browser {
  /** Global Privacy Control or Do Not Track is on. */
  optedOut: boolean;
  search: string;
  referrer: string;
  host: string;
  /** A finger, not a mouse. */
  coarse: boolean;
  width: number;
  /** This tab's own storage, when there is any. */
  store: Pick<Storage, "getItem" | "setItem"> | null;
  send: (url: string, body: string) => void;
}

const KEPT = "cognis.from";

const hostOf = (address: string): string => {
  try {
    return new URL(address).hostname;
  } catch {
    return "";
  }
};

/** `utm_source`, else the host of the page that linked here, else "direct". The server checks it again. */
export function cameFrom(search: string, referrer: string, host: string): string {
  const named = new URLSearchParams(search).get("utm_source")?.trim() ?? "";
  if (named !== "") return named.slice(0, 200);
  const from = hostOf(referrer);
  return from === "" || from === host ? "direct" : from;
}

export const deviceOf = (coarse: boolean, width: number): Device => (!coarse ? "desktop" : width < 768 ? "phone" : "tablet");

export function newVisits(browser: () => Browser): { firstSource: () => string | undefined; visit: (path: string) => void } {
  let first: string | null = null;
  let last: string | null = null;

  const source = (b: Browser): string => {
    if (first !== null) return first;
    try {
      first = b.store?.getItem(KEPT) ?? null;
    } catch {
      // Storage is shut; memory will do.
    }
    if (first !== null) return first;
    first = cameFrom(b.search, b.referrer, b.host);
    try {
      b.store?.setItem(KEPT, first);
    } catch {
      // As above.
    }
    return first;
  };

  return {
    firstSource: () => {
      const b = browser();
      return b.optedOut ? undefined : source(b);
    },
    visit: (path) => {
      // "/app" only sends people on, and a change of query or anchor is the same page.
      if (path === last || path === "/app" || path === "/app/") return;
      last = path;
      try {
        const b = browser();
        if (!b.optedOut) b.send("/api/v1/visit", JSON.stringify({ page: path, source: source(b), device: deviceOf(b.coarse, b.width) }));
      } catch {
        // A count that fails is not this page's business.
      }
    },
  };
}

const session = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

export const visits = newVisits(() => ({
  optedOut: ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true) || navigator.doNotTrack === "1",
  search: window.location.search,
  referrer: document.referrer,
  host: window.location.hostname,
  coarse: window.matchMedia("(pointer: coarse)").matches,
  width: window.innerWidth,
  store: session(),
  send: (url, body) => {
    navigator.sendBeacon(url, body);
  },
}));
