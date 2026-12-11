import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { apiKey, type Outcome } from "../api/client.js";
import type { ApiError } from "../api/schemas.js";
import { router, type Location } from "../platform/router.js";

// Orchestration: the only place screens get data and the address from. Render components take
// what these return and never import the API.

export const useLocation = (): Location => useSyncExternalStore(router.subscribe, router.get);

export type Resource<T> = { state: "loading" } | { state: "error"; error: ApiError; retry: () => void } | { state: "ready"; data: T; refresh: () => void };

/** Every resource's cache, so changing the API key can clear them all. */
const caches = new Set<Map<string, unknown>>();

/**
 * One kind of data (runs, a run, a timeline...) with its own typed cache: the last good reply
 * per key, shown at once when a screen comes back while a fresh copy loads. The returned hook
 * cancels its request when the screen goes away.
 */
export function resource<T>(fetcher: (key: string, signal: AbortSignal) => Promise<Outcome<T>>): (key: string | null) => Resource<T> {
  const cache = new Map<string, T>();
  caches.add(cache);
  return function useThis(key: string | null): Resource<T> {
    const [state, setState] = useState<{ key: string | null; outcome: Outcome<T> | null }>({ key: null, outcome: null });
    const [nonce, setNonce] = useState(0);
    const fetchRef = useRef(fetcher);
    fetchRef.current = fetcher;

    useEffect(() => {
      if (key === null) return;
      const ctrl = new AbortController();
      void fetchRef.current(key, ctrl.signal).then((outcome) => {
        if (ctrl.signal.aborted) return;
        if (outcome.ok) cache.set(key, outcome.data);
        setState({ key, outcome });
      });
      return () => ctrl.abort();
    }, [key, nonce]);

    const again = useCallback(() => setNonce((n) => n + 1), []);
    if (key === null) return { state: "loading" };
    const current = state.key === key ? state.outcome : null;
    if (current !== null && !current.ok) return { state: "error", error: current.error, retry: again };
    if (current !== null && current.ok) return { state: "ready", data: current.data, refresh: again };
    const hit = cache.get(key);
    if (hit !== undefined) return { state: "ready", data: hit, refresh: again };
    return { state: "loading" };
  };
}

/** The API key, shared by every screen; changing it clears cached replies. */
type KeyListener = () => void;
const keyListeners = new Set<KeyListener>();
let currentKey = apiKey.get();

export const session = {
  set(key: string | null): void {
    apiKey.set(key);
    currentKey = key;
    for (const c of caches) c.clear();
    for (const l of keyListeners) l();
  },
};

export const useApiKey = (): string | null =>
  useSyncExternalStore(
    (l) => {
      keyListeners.add(l);
      return () => keyListeners.delete(l);
    },
    () => currentKey,
  );
