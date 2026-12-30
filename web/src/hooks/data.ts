import { lookTokens, PLAIN, type Look } from "../domain/look.js";
import { overrideTokens } from "../platform/look.js";
import { venueWallet, type VenueWallet } from "../platform/venue-wallet.js";
import { privy } from "../platform/privy.js";
import { push } from "../platform/push.js";
import { wallets, type WalletInfo } from "../platform/wallet.js";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, apiKey, type Outcome } from "../api/client.js";
import type { ApiError } from "../api/schemas.js";
import { router, type Location } from "../platform/router.js";

// Orchestration: the only place screens get data and the address from. Render components take
// what these return and never import the API.

export const useLocation = (): Location => useSyncExternalStore(router.subscribe, router.get);

export type Resource<T> = { state: "loading" } | { state: "error"; error: ApiError; retry: () => void } | { state: "ready"; data: T; refresh: () => void; stale?: ApiError };

/** Failures that say nothing about the data itself, so the last good copy stays on screen. */
const PASSING = new Set(["network", "unavailable", "bad_reply", "rate_limited", "timeout"]);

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
        // A key that stops working (revoked, expired) signs the person out with the reason,
        // instead of every panel failing on its own.
        else if (outcome.error.code === "unauthorized" && currentKey !== null) session.expire("Your key stopped working. It may have been revoked. Sign in again.");
        setState({ key, outcome });
      });
      return () => ctrl.abort();
    }, [key, nonce]);

    const again = useCallback(() => setNonce((n) => n + 1), []);
    if (key === null) return { state: "loading" };
    const current = state.key === key ? state.outcome : null;
    if (current !== null && !current.ok) {
      const kept = cache.get(key);
      if (kept !== undefined && PASSING.has(current.error.code)) return { state: "ready", data: kept, refresh: again, stale: current.error };
      return { state: "error", error: current.error, retry: again };
    }
    if (current !== null && current.ok) return { state: "ready", data: current.data, refresh: again };
    const hit = cache.get(key);
    if (hit !== undefined) return { state: "ready", data: hit, refresh: again };
    return { state: "loading" };
  };
}

/** Solana wallets in this browser, as they announce themselves. */
export const useWallets = (): readonly WalletInfo[] => useSyncExternalStore(wallets.subscribe, wallets.get);

/** The look being tried from /app/ui, and a way to change it. */
let look: Look = PLAIN;
const lookHeard = new Set<() => void>();
const setLook = (next: Look): void => {
  look = next;
  overrideTokens(lookTokens(next));
  for (const f of lookHeard) f();
};
const hearLook = (f: () => void): (() => void) => {
  lookHeard.add(f);
  return () => lookHeard.delete(f);
};
export const useLook = (): [Look, (l: Look) => void] => [useSyncExternalStore(hearLook, () => look), setLook];

/** The wallet picked for Pump.fun in this tab. */
export const useVenueWallet = (): VenueWallet | null => useSyncExternalStore(venueWallet.subscribe, venueWallet.get);

/** The sign-in providers this server has set up ("github", "google"). */
export const useProviders = resource((_key, signal) => api.providers(signal));

/** Offers the Privy wallet and sign-in where the server has them, and says when Privy's code is wanted. */
export function usePrivyOffer(): { offered: boolean; wanted: string | null } {
  const providers = useProviders("providers");
  const id = providers.state === "ready" ? providers.data.privy_app_id : null;
  useEffect(() => {
    if (id !== null) privy.offer(id);
  }, [id]);
  return { offered: id !== null, wanted: useSyncExternalStore(privy.subscribe, privy.wanted) };
}

/** The API key, shared by every screen; changing it clears cached replies. */
type KeyListener = () => void;
const keyListeners = new Set<KeyListener>();
let currentKey = apiKey.get();

let signedOutBecause: string | null = null;

export const session = {
  set(key: string | null): void {
    apiKey.set(key);
    currentKey = key;
    if (key !== null) signedOutBecause = null;
    // MN-PH-3: however this device was signed out, it stops being told things.
    else void push.off();
    for (const c of caches) c.clear();
    for (const l of keyListeners) l();
  },
  /** Sign out and remember why, for the sign-in screen to say. */
  expire(reason: string): void {
    signedOutBecause = reason;
    session.set(null);
  },
};

/** Why the person was signed out, if it was not their choice. */
export const useSignedOutBecause = (): string | null =>
  useSyncExternalStore(
    (l) => {
      keyListeners.add(l);
      return () => keyListeners.delete(l);
    },
    () => signedOutBecause,
  );

/** Re-fetch every `ms` while `active` (a run still running), keeping what is shown meanwhile. */
export function usePolling(res: Resource<unknown>, active: boolean, ms = 3000): void {
  const refresh = res.state === "ready" ? res.refresh : null;
  useEffect(() => {
    if (!active || refresh === null) return;
    const id = window.setInterval(refresh, ms);
    return () => window.clearInterval(id);
  }, [active, refresh, ms]);
}

export const useApiKey = (): string | null =>
  useSyncExternalStore(
    (l) => {
      keyListeners.add(l);
      return () => keyListeners.delete(l);
    },
    () => currentKey,
  );
