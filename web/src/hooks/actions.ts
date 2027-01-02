import { z } from "zod";
import { strategyPath } from "../domain/venue.js";
import { venueWallet } from "../platform/venue-wallet.js";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "../api/client.js";
import type { Access, ApiError, Backtest, Basket, BasketStarted, Comparison, Guardrails, HuntPreview, Match, OptimisePart, ProfilePatch, RecordCheck, ScenarioRun, Sweep, Visibility } from "../api/schemas.js";
import { base58Encode } from "../domain/base58.js";
import { periodBody, type Period } from "../domain/period.js";
import { bodyOf, type Draft } from "../domain/strategy-file.js";
import { router } from "../platform/router.js";
import { squarePicture } from "../platform/picture.js";
import { saveFile } from "../platform/files.js";
import { sentTrades } from "../platform/sent.js";
import { privy, type Outside } from "../platform/privy.js";
import { visits } from "../platform/visit.js";
import { push } from "../platform/push.js";
import { connectWallet, type Account } from "../platform/wallet.js";
import { install, type InstallOffer } from "../platform/install.js";
import type { PushHere } from "../platform/push.js";
import type { TelegramCode } from "../api/schemas.js";
import { inboxChanged } from "./queries.js";
import { session } from "./data.js";
import { BacktestRecord, type Checked } from "../api/schemas.js";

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

/** Something the server is asked to do; `then` reloads what it changed. */
const useSimple = <A extends unknown[]>(send: (...args: A) => Promise<{ ok: true } | { ok: false; error: ApiError }>, then: () => void): Action<A> =>
  useAction(
    useCallback(
      async (...args: A) => {
        const r = await send(...args);
        if (!r.ok) return r.error;
        then();
        return null;
      },
      [send, then],
    ),
  );
export const useAsset = (then: () => void): Action<[boolean, string, string]> => useSimple(api.setAsset, then);
export const useStopDeployment = (then: () => void): Action<[string]> => useSimple(api.stopDeployment, then);
export const useConnectVenue = (then: () => void): Action<[{ label: string; key: string; account?: string }]> => useSimple(api.connect, then);
export const useDisconnectVenue = (then: () => void): Action<[string]> => useSimple(api.disconnect, then);
export const useStateSignup = (then: () => void): Action<[]> => useSimple(api.stateSignup, then);
export const useSaveProfile = (then: () => void): Action<[ProfilePatch]> => useSimple(api.saveProfile, then);
/** Show the profile to everyone, under a new handle when one is given, or to no one. */
export const usePublish = (then: () => void): Action<[Visibility, string?]> =>
  useAction(
    useCallback(
      async (visibility: Visibility, handle?: string) => {
        if (handle !== undefined) {
          const named = await api.saveProfile({ handle });
          if (!named.ok) return named.error;
        }
        const r = await api.setVisibility(visibility);
        if (!r.ok) return r.error;
        then();
        return null;
      },
      [then],
    ),
  );
/** A new picture from a file, or none. */
export const usePicture = (then: () => void): Action<[Blob | null]> =>
  useAction(
    useCallback(
      async (file: Blob | null) => {
        const picture = file === null ? null : await squarePicture(file);
        if (file !== null && picture === null) return { code: "picture", message: "That file could not be read as a picture.", fix: "Try a JPEG or PNG." };
        const r = picture === null ? await api.dropPicture() : await api.setPicture(picture);
        if (!r.ok) return r.error;
        then();
        return null;
      },
      [then],
    ),
  );

// The leaderboard.
export const useList = (then: () => void): Action<[unknown]> => useSimple(api.list, then);
export const useWithdraw = (then: () => void): Action<[string]> => useSimple(api.withdraw, then);
export const useAnswer = (then: () => void): Action<[string, string, boolean]> => useSimple(api.answer, then);

/** Ask for a strategy, or pay for it; `access` is where that stands. */
export function useAccess(then: () => void): { ask: Action<[string, string]>; check: Action<[string]>; access: Access | null } {
  const [access, setAccess] = useState<Access | null>(null);
  const ask = useAction(
    useCallback(
      async (id: string, note: string) => {
        const r = await api.ask(id, note);
        if (!r.ok) return r.error;
        setAccess(r.data);
        then();
        return null;
      },
      [then],
    ),
  );
  const check = useAction(
    useCallback(
      async (id: string) => {
        const r = await api.checkPayment(id);
        if (!r.ok) return r.error;
        setAccess(r.data);
        if (r.data.status === "paying") return { code: "waiting", message: "No payment has arrived yet.", fix: "It can take half a minute after you approve it." };
        then();
        return null;
      },
      [then],
    ),
  );
  return { ask, check, access };
}

/** Start someone's strategy on paper, then open the desk. */
export const useFollow = (): Action<[string]> =>
  useAction(
    useCallback(async (listing: string) => {
      const r = await api.follow(listing);
      if (!r.ok) return r.error;
      router.go(`/app/desk/${r.data.deployment}`);
      return null;
    }, []),
  );

/** Test a basket, then put its legs on paper. `key` is the exact basket the result is for. */
export function useBasket(): { test: Action<[unknown]>; start: Action<[unknown]>; result: { key: string; data: Basket } | null; started: BasketStarted | null } {
  const [result, setResult] = useState<{ key: string; data: Basket } | null>(null);
  const [started, setStarted] = useState<BasketStarted | null>(null);
  const test = useAction(
    useCallback(async (body: unknown) => {
      const r = await api.basket(body);
      if (!r.ok) return r.error;
      setStarted(null);
      setResult({ key: JSON.stringify(body), data: r.data });
      return null;
    }, []),
  );
  const start = useAction(
    useCallback(async (body: unknown) => {
      const r = await api.startBasket(body);
      if (!r.ok) return r.error;
      setStarted(r.data);
      return null;
    }, []),
  );
  return { test, start, result, started };
}

export const useDownload = (): Action<[string, string, { from: number; to: number }?]> =>
  useAction(
    useCallback(async (symbol: string, timeframe: string, range?: { from: number; to: number }) => {
      const r = await api.candleFile(symbol, timeframe, range);
      if (!r.ok) return r.error;
      saveFile(`cognis-${symbol}-${timeframe}.csv`, r.data);
      return null;
    }, []),
  );

export interface Check {
  /** The exact draft `at` is for. */
  readonly key: string;
  readonly at: Checked | null;
  /** What the file last read as, kept while it is being typed. */
  readonly good: (Checked & { valid: true }) | null;
  readonly error: ApiError | null;
}
const SETTLE_MS = 300;
/** Has the server read a draft, once typing pauses. */
export function useCheck(draft: Draft): Check & { fresh: boolean } {
  const key = JSON.stringify(bodyOf(draft));
  const [check, setCheck] = useState<Check>({ key: "", at: null, good: null, error: null });
  const latest = useRef(draft);
  latest.current = draft;
  const first = useRef(true);
  useEffect(() => {
    const ctrl = new AbortController();
    const wait = setTimeout(
      () =>
        void (async () => {
          const d = latest.current;
          const r = await api.check(bodyOf(d), ctrl.signal);
          // Values passed to a file that has changed under them: read the file by itself, so they can be fitted to it.
          const alone = r.ok && !r.data.valid && Object.keys(d.params).length > 0 ? await api.check({ source: d.source }, ctrl.signal) : null;
          if (ctrl.signal.aborted) return;
          if (alone?.ok === true && alone.data.valid) {
            const good = alone.data;
            return setCheck({ key, at: r.ok ? r.data : null, good, error: null });
          }
          setCheck((c) => (r.ok ? { key, at: r.data, good: r.data.valid ? r.data : c.good, error: null } : { ...c, key, error: r.error }));
        })(),
      first.current ? 0 : SETTLE_MS,
    );
    first.current = false;
    return () => {
      clearTimeout(wait);
      ctrl.abort();
    };
  }, [key]);
  return { ...check, fresh: check.key === key };
}

export interface Proof {
  /** The exact spec and guardrails these results are for. */
  key: string;
  match: Match;
  backtest: Backtest;
}
export const proofKey = (draft: unknown, policy: Guardrails | null, period: Period): string => JSON.stringify([draft, policy, period]);

/** What a test is doing now, for the screen that waits on it. */
export type Phase = "tiers" | "full";

/** Save a draft, test it on every tier, then in full on one: that test is kept with the version. */
export function useProve(save: Save): Action<[unknown, string | null, Guardrails | null, Period]> & { proof: Proof | null; phase: Phase } {
  const [proof, setProof] = useState<Proof | null>(null);
  const [phase, setPhase] = useState<Phase>("tiers");
  const action = useAction(
    useCallback(async (draft: unknown, program: string | null, policy: Guardrails | null, period: Period) => {
      setPhase("tiers");
      const s = await save(draft);
      if (!s.ok) return s.error;
      const match = await api.match({ playbook: s.ref }, periodBody(period));
      if (!match.ok) return match.error;
      setPhase("full");
      const backtest = await api.backtest({ playbook: s.ref }, program ?? match.data.suggested ?? "squire", policy, periodBody(period));
      if (!backtest.ok) return backtest.error;
      setProof({ key: proofKey(draft, policy, period), match: match.data, backtest: backtest.data });
      return null;
    }, [save]),
  );
  return { ...action, proof, phase };
}

export interface SweepRun {
  key: string;
  /** Markets finished so far, of `total`. */
  parts: readonly Sweep[];
  total: number;
  /** What is being tested now. */
  now: string | null;
}
/** Nine variants a market, one market at a time, so each shows as it finishes. */
export function useSweep(): Action<[string, unknown, string, Guardrails | null, readonly string[], readonly { symbol: string; timeframe: string }[], Period]> & { sweep: SweepRun | null } {
  const [sweep, setSweep] = useState<SweepRun | null>(null);
  const action = useAction(
    useCallback(async (key: string, draft: unknown, program: string, policy: Guardrails | null, over: readonly string[], markets: readonly { symbol: string; timeframe: string }[], period: Period) => {
      const parts: Sweep[] = [];
      let failed: ApiError | null = null;
      for (const m of markets) {
        setSweep({ key, parts: [...parts], total: markets.length, now: `${m.symbol} ${m.timeframe}` });
        const r = await api.sweep(draft, program, policy, over, m.symbol, m.timeframe, periodBody(period));
        if (r.ok) parts.push(r.data);
        else failed = { ...r.error, message: `${m.symbol} ${m.timeframe}: ${r.error.message}` };
      }
      setSweep({ key, parts, total: markets.length, now: null });
      return failed;
    }, []),
  );
  return { ...action, sweep };
}

export interface MapRun {
  readonly key: string;
  readonly parts: readonly Sweep[];
  readonly busy: boolean;
  readonly error: ApiError | null;
}
/** The tests around a strategy over two of its variables, a part at a time. `over`: which; empty for its first two. `draft`: null while it is not what `key` was tested with. */
export function useMap(tested: string | null, draft: object | null, program: string, policy: Guardrails | null, period: Period, over: readonly string[]): MapRun & { retry: () => void } {
  const [run, setRun] = useState<MapRun>({ key: "", parts: [], busy: false, error: null });
  const [tries, setTries] = useState(0);
  const key = tested === null ? null : `${tested} ${over.join(" ")}`;
  const latest = useRef({ draft, program, policy, period, over });
  latest.current = { draft, program, policy, period, over };
  const whole = useRef("");
  const can = draft !== null;
  useEffect(() => {
    if (key === null || !can || whole.current === key) return;
    let gone = false;
    const { draft: d, program: p, policy: g, period: when, over: o } = latest.current;
    void (async () => {
      const parts: Sweep[] = [];
      setRun({ key, parts: [], busy: true, error: null });
      // The first part says how many there are.
      let total = 1;
      for (let part = 0; part < total; part += 1) {
        const r = await api.mapPart(d, p, g, o, part, periodBody(when));
        if (gone) return;
        if (!r.ok) return setRun({ key, parts: [...parts], busy: false, error: r.error });
        parts.push(r.data);
        total = r.data.map?.parts ?? 1;
        if (part >= total - 1) whole.current = key;
        setRun({ key, parts: [...parts], busy: part < total - 1, error: null });
      }
    })();
    return () => {
      gone = true;
    };
  }, [key, can, tries]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  return run.key === key ? { ...run, retry } : { key: key ?? "", parts: [], busy: key !== null && can, error: null, retry };
}

export interface OverRange {
  readonly name: string;
  readonly min: number;
  readonly max: number;
}
export interface OptimiseRun {
  readonly key: string;
  readonly parts: readonly OptimisePart[];
}
/** Every part of an optimisation, one after another, so results show as they come. `stop` keeps what there is. */
export function useOptimise(): Action<[string, unknown, string, Guardrails | null, Period, { over: readonly OverRange[]; tests: number; minTrades: number }]> & { optimised: OptimiseRun | null; stop: () => void } {
  const [optimised, setRun] = useState<OptimiseRun | null>(null);
  const stopped = useRef(false);
  useEffect(
    () => () => {
      stopped.current = true;
    },
    [],
  );
  const action = useAction(
    useCallback(async (key: string, draft: unknown, program: string, policy: Guardrails | null, period: Period, setup: { over: readonly OverRange[]; tests: number; minTrades: number }) => {
      stopped.current = false;
      setRun(null);
      const parts: OptimisePart[] = [];
      let total = 1;
      for (let part = 0; part < total; part += 1) {
        const r = await api.optimise({ draft, program, over: setup.over, tests: setup.tests, min_trades: setup.minTrades, part }, policy, periodBody(period));
        if (stopped.current) return null;
        if (!r.ok) return r.error;
        parts.push(r.data);
        total = r.data.parts;
        setRun({ key, parts: [...parts] });
      }
      return null;
    }, []),
  );
  const stop = useCallback(() => {
    stopped.current = true;
  }, []);
  return { ...action, optimised, stop };
}

/** A backtest record from a file, or null when it is something else. */
export const readRecord = (json: unknown): BacktestRecord | null => BacktestRecord.safeParse(json).data ?? null;

/** Runs a record again and says whether it is the same. */
export function useCheckRecord(): Action<[unknown]> & { result: RecordCheck | null } {
  const [result, setResult] = useState<RecordCheck | null>(null);
  const action = useAction(
    useCallback(async (record: unknown) => {
      setResult(null);
      const r = await api.checkRecord(record);
      if (!r.ok) return r.error;
      setResult(r.data);
      return null;
    }, []),
  );
  return { ...action, result };
}

/** Plays a kept test again from its own record. */
export function useReplay(): Action<[string]> & { result: RecordCheck | null } {
  const [result, setResult] = useState<RecordCheck | null>(null);
  const action = useAction(
    useCallback(async (test: string) => {
      setResult(null);
      const r = await api.replay(test);
      if (!r.ok) return r.error;
      setResult(r.data.replay);
      return null;
    }, []),
  );
  return { ...action, result };
}

/** Makes running guardrails tighter; `then` reloads the run. */
export const useTighten = (then: () => void): Action<[string, Partial<Guardrails>]> => useSimple(api.tighten, then);

export const useSetSize = (then: () => void): Action<[string, number]> => useSimple(api.setSize, then);
export const useOpenHedge = (then: () => void): Action<Parameters<typeof api.openHedge>> => useSimple(api.openHedge, then);
export const useCloseHedge = (then: () => void): Action<[string]> => useSimple(api.closeHedge, then);

// Token hunts.
/** What the filters let through right now. `key` is the exact hunt it is for. */
export function usePreviewHunt(): Action<[unknown]> & { result: { key: string; data: HuntPreview } | null } {
  const [result, setResult] = useState<{ key: string; data: HuntPreview } | null>(null);
  const action = useAction(
    useCallback(async (hunt: unknown) => {
      const r = await api.previewHunt(hunt);
      if (!r.ok) return r.error;
      setResult({ key: JSON.stringify(hunt), data: r.data });
      return null;
    }, []),
  );
  return { ...action, result };
}
export const useStartHunt = (): Action<[unknown]> =>
  useAction(
    useCallback(async (hunt: unknown) => {
      const r = await api.startHunt(hunt);
      if (!r.ok) return r.error;
      router.go(strategyPath(r.data.hunt));
      return null;
    }, []),
  );
export const useStopHunt = (then: () => void): Action<[string]> => useSimple(api.stopHunt, then);
export const useDeclineSwap = (then: () => void): Action<[string, string]> => useSimple(api.declineSwap, then);

/** Picks the wallet Pump.fun strategies trade from. It gives an address; it approves nothing. */
export const useConnectPumpWallet = (): Action<[string]> =>
  useAction(
    useCallback(async (name: string) => {
      const w = await connectWallet(name);
      if (!w.ok) return { code: "wallet", message: w.message };
      venueWallet.set({ name, address: w.value.address });
      return null;
    }, []),
  );
export const forgetPumpWallet = (): void => venueWallet.set(null);

/** Connects the wallet a live hunt trades from, then starts it. */
export const useStartLiveHunt = (): Action<[string, string, string]> =>
  useAction(
    useCallback(async (trial: string, wallet: string, confirm: string) => {
      const w = await connectWallet(wallet);
      if (!w.ok) return { code: "wallet", message: w.message };
      const r = await api.startLiveHunt({ trial, wallet: w.value.address, confirm });
      if (!r.ok) return r.error;
      router.go(strategyPath(r.data.hunt));
      return null;
    }, []),
  );

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
/** Signed trades that Cognis has not yet passed on, for this page only. */
const signed = new Map<string, string>();
const BOOK_TRIES = 12;
const BOOK_EVERY_MS = 2_500;
/**
 * One live trade: the server prepares it, the wallet shows, signs and sends it, and the server
 * books what the chain says happened. A signature is kept, so asking again never sends twice.
 */
export function useSignSwap(then: () => void): Action<[string, string, string, string]> {
  const [account, setAccount] = useState<Account | null>(null);
  return useAction(
    useCallback(
      async (hunt: string, ask: string, wallet: string, address: string) => {
        let signature = sentTrades.get(ask);
        if (signature === null) {
          let from = account;
          if (from === null) {
            const w = await connectWallet(wallet);
            if (!w.ok) return { code: "wallet", message: w.message };
            from = w.value;
          }
          if (from.address !== address) return { code: "wallet", message: "That is a different wallet account.", fix: "Switch to the one this strategy was started with." };
          setAccount(from);
          const built = await api.buildSwap(hunt, ask);
          if (!built.ok) return built.error;
          if (from.signOnly === null) {
            const out = await from.send(bytesOf(built.data.transaction));
            if (!out.ok) return { code: "wallet", message: out.message };
            signature = base58Encode(out.value);
            sentTrades.keep(ask, signature, Date.now());
          } else {
            const out = await from.signOnly(bytesOf(built.data.transaction));
            if (!out.ok) return { code: "wallet", message: out.message };
            // Kept before it is sent: whatever happens next, this trade is not signed twice.
            signature = base58Encode(out.value.slice(1, 65));
            sentTrades.keep(ask, signature, Date.now());
            signed.set(ask, btoa(Array.from(out.value, (v) => String.fromCharCode(v)).join("")));
          }
        }
        const unsent = signed.get(ask);
        if (unsent !== undefined) {
          const r = await api.relaySwap(hunt, ask, unsent);
          if (r.ok) signed.delete(ask);
          else if (r.error.code === "conflict") {
            signed.delete(ask);
            sentTrades.forget(ask);
            then();
            return r.error;
          }
        }
        for (let i = 0; i < BOOK_TRIES; i++) {
          const r = await api.confirmSwap(hunt, ask, signature);
          // Only "that transaction did not make this trade" clears the way to sign again.
          if (!r.ok && r.error.code === "conflict") {
            sentTrades.forget(ask);
            then();
            return r.error;
          }
          if (r.ok && r.data.booked) {
            sentTrades.forget(ask);
            then();
            return null;
          }
          await new Promise((done) => setTimeout(done, BOOK_EVERY_MS));
        }
        if (sentTrades.lost(ask, Date.now())) {
          sentTrades.forget(ask);
          signed.delete(ask);
          then();
          return { code: "lost", message: "That trade never reached Solana, and can no longer do so. Nothing was spent.", fix: "Sign it again." };
        }
        return { code: "waiting", message: "It was sent, and Solana has not confirmed it yet.", fix: "Press the button again to check. It will not be sent twice." };
      },
      [account, then],
    ),
  );
}

type Save = (spec: unknown) => Promise<{ ok: true; ref: string } | { ok: false; error: ApiError }>;

/** Saves a playbook when it changed since the last save, and says which version to run. */
export function useSavedPlaybook(initial: { ref: string; key: string } | null): { ref: string | null; key: string | null; save: Save } {
  const [saved, setSaved] = useState(initial);
  const save = useCallback(
    async (spec: unknown): Promise<{ ok: true; ref: string } | { ok: false; error: ApiError }> => {
      const key = JSON.stringify(spec);
      if (saved !== null && saved.key === key) return { ok: true, ref: saved.ref };
      const r = await api.savePlaybook(spec, saved?.ref.split("@")[0] ?? null);
      if (!r.ok) return r;
      setSaved({ ref: r.data.playbook, key });
      return { ok: true, ref: r.data.playbook };
    },
    [saved],
  );
  return { ref: saved?.ref ?? null, key: saved?.key ?? null, save };
}

/** Saves without starting anything. */
export const useSaveStrategy = (save: Save): Action<[unknown]> =>
  useAction(
    useCallback(
      async (spec: unknown) => {
        const s = await save(spec);
        return s.ok ? null : s.error;
      },
      [save],
    ),
  );
/** Keeps the open step in the address, so a reload or a shared link comes back to it. */
export const replaceUrl = (step: string): void => router.note(`${window.location.pathname}?${new URLSearchParams([...new URLSearchParams(window.location.search)].filter(([k]) => k !== "step").concat([["step", step]])).toString()}`);

export type Launch = { mode: "paper" } | { mode: "sandbox"; connection: string } | { mode: "live"; connection: string; program: string; confirm: string };

/** Save if needed, then run the validation loop on that exact version. */
export const useValidate = (save: Save, then: () => void): Action<[unknown, string, Guardrails | null]> =>
  useAction(
    useCallback(
      async (spec: unknown, program: string, policy: Guardrails | null) => {
        const s = await save(spec);
        if (!s.ok) return s.error;
        const r = await api.validate(s.ref, program, policy);
        if (!r.ok) return r.error;
        then();
        return null;
      },
      [save, then],
    ),
  );

/** Save if needed, start, then open the desk. The server refuses a live start that is not ready. */
export const useLaunch = (save: Save): Action<[unknown, Launch]> =>
  useAction(
    useCallback(
      async (spec: unknown, l: Launch) => {
        const s = await save(spec);
        if (!s.ok) return s.error;
        const r = l.mode === "live" ? await api.startLive({ playbook: s.ref, connection: l.connection, confirm: l.confirm }) : await api.start({ playbook: s.ref, ...l });
        if (!r.ok) return r.error;
        router.go(`/app/desk/${r.data.deployment}`);
        return null;
      },
      [save],
    ),
  );

/** Play a strategy through a scenario, and keep the reply. */
export function useRunScenario(): Action<[{ playbook: string } | { draft: unknown }, unknown]> & { result: ScenarioRun | null } {
  const [result, setResult] = useState<ScenarioRun | null>(null);
  const action = useAction(
    useCallback(async (which: { playbook: string } | { draft: unknown }, scenario: unknown) => {
      const r = await api.runScenario(which, scenario);
      if (!r.ok) return r.error;
      setResult(r.data);
      return null;
    }, []),
  );
  return { ...action, result };
}
export function useComparison(): Action<[readonly string[], readonly string[]]> & { result: Comparison | null } {
  const [result, setResult] = useState<Comparison | null>(null);
  const action = useAction(
    useCallback(async (playbooks: readonly string[], scenarios: readonly string[]) => {
      const r = await api.comparePlaybooks(playbooks, scenarios);
      if (!r.ok) return r.error;
      setResult(r.data);
      return null;
    }, []),
  );
  return { ...action, result };
}
/** Save a market scenario; `then` gets its new reference. */
export const useKeepScenario = (then: (ref: string) => void): Action<[unknown]> =>
  useAction(
    useCallback(
      async (scenario: unknown) => {
        const r = await api.createScenario(scenario);
        if (!r.ok) return r.error;
        then(`${r.data.id}@${String(r.data.version)}`);
        return null;
      },
      [then],
    ),
  );

/** Save shocks drawn for a recorded pool, then show them in their list. */
export const useSaveScenario = (): Action<[unknown]> =>
  useAction(
    useCallback(async (scenario: unknown) => {
      const r = await api.createScenario(scenario);
      if (!r.ok) return r.error;
      router.go(`/app/scenarios/pools?saved=${encodeURIComponent(`${r.data.id}@${String(r.data.version)}`)}`);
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

const NOT_THROUGH: ApiError = { code: "privy", message: "The sign-in did not go through.", fix: "Try again, or use another way." };
const NO_START: ApiError = { code: "privy", message: "Sign-in could not start.", fix: "Check your connection and try again." };
/** The browser is on its way to Google or X by then; a button that comes back sooner invites a second press. */
const LEAVING_MS = 10_000;

/** Privy's token is swapped for a key at once (MN-PV-3), and the person is in. */
const enter = async (token: string | null): Promise<ApiError | null> => {
  if (token === null) return NOT_THROUGH;
  const r = await api.privy(token, visits.firstSource());
  if (!r.ok) return r.error;
  privy.prepare();
  session.set(r.data.key);
  return null;
};

/** Sign in with Google or X: one press, there and back. */
export const useOutsideSignIn = (): Action<[Outside]> =>
  useAction(
    useCallback(async (to: Outside) => {
      try {
        await privy.leave(to);
        await new Promise((r) => setTimeout(r, LEAVING_MS));
        return null;
      } catch {
        return NO_START;
      }
    }, []),
  );

/** Back from Google or X: ends the sign-in with nothing more to press (MN-PV-7). `ready` once Privy may be used. */
export function useSignInReturn(ready: boolean): { busy: boolean; error: ApiError | null } {
  const back = useSyncExternalStore(privy.subscribe, privy.back, () => false);
  const started = useRef(false);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    if (!back || !ready || started.current) return;
    started.current = true;
    void privy
      .finish()
      .then(enter, () => NOT_THROUGH)
      .then((e) => {
        setError(e);
        privy.ended();
      });
  }, [back, ready]);
  return { busy: back, error };
}

/** Sign in with a code sent by email. `sentTo` once it is on its way. */
export function useEmailSignIn(): { send: Action<[string]>; code: Action<[string]>; sentTo: string | null; again: () => void } {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const send = useAction(
    useCallback(async (address: string) => {
      const email = z.email().safeParse(address.trim());
      if (!email.success) return { code: "privy", message: "That is not a whole email address." };
      try {
        await privy.sendCode(email.data);
      } catch {
        return { code: "privy", message: "The code could not be sent.", fix: "Check the address and try again." };
      }
      setSentTo(email.data);
      return null;
    }, []),
  );
  const code = useAction(
    useCallback(async (digits: string) => {
      let token: string | null;
      try {
        token = await privy.enterCode(digits);
      } catch {
        return { code: "privy", message: "That code did not work.", fix: "Check it, or have a new one sent." };
      }
      return enter(token);
    }, []),
  );
  return { send, code, sentTo, again: useCallback(() => setSentTo(null), []) };
}

export const useWalletSignIn = (): Action<[string]> =>
  useAction(
    useCallback(async (wallet: string) => {
      const w = await connectWallet(wallet);
      if (!w.ok) return { code: "wallet", message: w.message };
      const c = await api.challenge(w.value.address);
      if (!c.ok) return c.error;
      const sig = await w.value.sign(c.data.message);
      if (!sig.ok) return { code: "wallet", message: sig.message };
      const v = await api.verify(c.data.nonce, base58Encode(sig.value), visits.firstSource());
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

export const signOut = async (): Promise<void> => {
  void privy.logout().catch(() => undefined);
  // The server is told to forget this device while there is still a key to tell it with.
  // session.set turns push off here whether or not that arrives (MN-PH-3).
  const device = await push.current();
  if (device !== null) void api.dropDevice(device.endpoint);
  session.set(null);
  router.go("/app");
};

export const navigate = (to: string): void => router.go(to);

// Alerts, the inbox and where notifications go (SPEC.md "Market pattern alerts").
export const useAddAlert = (then: () => void): Action<[unknown]> => useSimple(api.addAlert, then);
export const useDropAlert = (then: () => void): Action<[string]> => useSimple(api.dropAlert, then);
export const useDropChannel = (then: () => void): Action<["telegram" | "webhook" | "push"]> => useSimple(api.dropChannel, then);
export const useMarkRead = (): Action<[readonly string[]]> =>
  useAction(
    useCallback(async (ids: readonly string[]) => {
      const all = await Promise.all(ids.map((id) => api.markRead(id)));
      inboxChanged();
      return all.find((r) => !r.ok)?.error ?? null;
    }, []),
  );
export function useTelegram(): Action<[]> & { code: TelegramCode | null } {
  const [code, setCode] = useState<TelegramCode | null>(null);
  const act = useAction(
    useCallback(async () => {
      const r = await api.telegramCode();
      if (!r.ok) return r.error;
      setCode(r.data);
      return null;
    }, []),
  );
  return { ...act, code };
}
/** The signing secret is given once, here. */
export function useWebhook(then: () => void): Action<[string]> & { secret: string | null } {
  const [secret, setSecret] = useState<string | null>(null);
  const act = useAction(
    useCallback(
      async (url: string) => {
        const r = await api.setWebhook(url.trim(), "notable");
        if (!r.ok) return r.error;
        setSecret(r.data.secret);
        then();
        return null;
      },
      [then],
    ),
  );
  return { ...act, secret };
}

/** Push on this device: whether it can, whether it is on, and turning it on and off. */
export function usePushHere(key: string | null, then: () => void): { here: PushHere | null; on: Action<[]>; off: Action<[]> } {
  const [here, setHere] = useState<PushHere | null>(null);
  useEffect(() => {
    let open = true;
    void push.state().then((s) => {
      if (open) setHere(s);
    });
    return () => {
      open = false;
    };
  }, []);
  const on = useAction(
    useCallback(async () => {
      if (key === null) return { code: "push", message: "Push is not set up on this server yet." };
      const r = await push.on(key);
      if (!r.ok) {
        setHere(await push.state());
        return { code: "push", message: r.message };
      }
      const added = await api.addDevice(r.device);
      if (!added.ok) {
        await push.off();
        return added.error;
      }
      setHere("on");
      void push.hello();
      then();
      return null;
    }, [key, then]),
  );
  const off = useAction(
    useCallback(async () => {
      const device = await push.current();
      const r = device === null ? null : await api.dropDevice(device.endpoint);
      await push.off();
      setHere("off");
      then();
      return r === null || r.ok ? null : r.error;
    }, [then]),
  );
  return { here, on, off };
}

/** Whether to offer notifications unasked, and putting it off for good. */
export function usePushAsk(): { asks: boolean; later: () => void } {
  const [asks, setAsks] = useState(() => push.asks(install.way() === "done"));
  return {
    asks,
    later: useCallback(() => {
      push.later();
      setAsks(false);
    }, []),
  };
}

/** Whether the browser can install Cognis, and doing it. */
export function useInstall(): { offer: InstallOffer; install: () => void; dismiss: () => void } {
  return { offer: useSyncExternalStore(install.subscribe, install.get), install: () => void install.ask(), dismiss: install.dismiss };
}
/** Whether there is a connection, as the browser knows it. */
export const useOnline = (): boolean =>
  useSyncExternalStore(
    (f) => {
      window.addEventListener("online", f);
      window.addEventListener("offline", f);
      return () => {
        window.removeEventListener("online", f);
        window.removeEventListener("offline", f);
      };
    },
    () => navigator.onLine,
  );
