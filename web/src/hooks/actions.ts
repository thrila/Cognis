import { useCallback, useState } from "react";
import { api } from "../api/client.js";
import type { ApiError } from "../api/schemas.js";
import { base58Encode } from "../domain/base58.js";
import { router } from "../platform/router.js";
import { connectWallet, hasWallet } from "../platform/wallet.js";
import { session } from "./data.js";

// Things a person does that change something: start a run, sign in, make or revoke a key.
// Each returns its busy state and the error to show next to the control that caused it.

export interface Action<A extends unknown[]> {
  run: (...args: A) => Promise<void>;
  busy: boolean;
  error: ApiError | null;
}

function useAction<A extends unknown[]>(fn: (...args: A) => Promise<ApiError | null>): Action<A> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = useCallback(
    async (...args: A): Promise<void> => {
      setBusy(true);
      setError(null);
      try {
        setError(await fn(...args));
      } finally {
        setBusy(false);
      }
    },
    [fn],
  );
  return { run, busy, error };
}

export const useStartRun = (): Action<[{ strategy: string; tape: string; scenario: string }]> =>
  useAction(
    useCallback(async (body: { strategy: string; tape: string; scenario: string }) => {
      const r = await api.startRun(body);
      if (!r.ok) return r.error;
      router.go(`/app/runs/${r.data.id}`);
      return null;
    }, []),
  );

/** End a live run now; `then` reloads the run so its final report shows. */
export const useStopRun = (then: () => void): Action<[string]> =>
  useAction(
    useCallback(
      async (run: string) => {
        const r = await api.stopRun(run);
        if (!r.ok) return r.error;
        then();
        return null;
      },
      [then],
    ),
  );

/** Save a drawn scenario, then show it in the Scenarios list. */
export const useSaveScenario = (): Action<[unknown]> =>
  useAction(
    useCallback(async (scenario: unknown) => {
      const r = await api.createScenario(scenario);
      if (!r.ok) return r.error;
      router.go(`/app/scenarios?saved=${encodeURIComponent(`${r.data.id}@${String(r.data.version)}`)}`);
      return null;
    }, []),
  );

export const useDevSignIn = (): Action<[]> =>
  useAction(
    useCallback(async () => {
      const r = await api.devKey();
      if (!r.ok) return r.error.code === "not_found" || r.error.code === "forbidden" ? { ...r.error, message: "Development keys are off on this server.", fix: "Sign in with a wallet, or paste a key." } : r.error;
      session.set(r.data.key);
      return null;
    }, []),
  );

export const usePasteKey = (): Action<[string]> =>
  useAction(
    useCallback(async (key: string) => {
      const k = key.trim();
      if (!/^cg_[A-Za-z0-9]{10,}$/.test(k)) return Promise.resolve({ code: "invalid_input", message: "That is not a Cognis key.", fix: "Keys start with cg_ and are shown once when made." });
      session.set(k);
      // Check it works before moving on.
      const r = await api.runs();
      if (!r.ok) {
        session.set(null);
        return r.error.code === "unauthorized" ? { ...r.error, message: "That key was not accepted.", fix: "It may have been revoked. Make a new one." } : r.error;
      }
      return null;
    }, []),
  );

export const walletAvailable = hasWallet;

export const useWalletSignIn = (): Action<[]> =>
  useAction(
    useCallback(async () => {
      const w = await connectWallet();
      if (!w.ok) return { code: "wallet", message: w.message };
      const c = await api.challenge(w.value.address);
      if (!c.ok) return c.error;
      const sig = await w.value.sign(c.data.message);
      if (!sig.ok) return { code: "wallet", message: sig.message };
      const v = await api.verify(c.data.nonce, base58Encode(sig.value));
      if (!v.ok) return v.error;
      session.set(v.data.key);
      return null;
    }, []),
  );

export function useKeys(): { add: Action<[string]>; revoke: Action<[string]>; issued: { id: string; key: string } | null; revoked: string | null } {
  const [issued, setIssued] = useState<{ id: string; key: string } | null>(null);
  const [revoked, setRevoked] = useState<string | null>(null);
  const add = useAction(
    useCallback(async (label: string) => {
      const r = await api.addKey(label.trim() === "" ? "agent" : label.trim());
      if (!r.ok) return r.error;
      setIssued({ id: r.data.key_id, key: r.data.key });
      return null;
    }, []),
  );
  const revoke = useAction(
    useCallback(async (id: string) => {
      const r = await api.revokeKey(id.trim());
      if (!r.ok) return r.error;
      setRevoked(id.trim());
      return null;
    }, []),
  );
  return { add, revoke, issued, revoked };
}

export const signOut = (): void => {
  session.set(null);
  router.go("/app");
};

export const navigate = (to: string): void => router.go(to);
