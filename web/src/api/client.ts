import { z } from "zod";
import { ApiError, Challenge, Envelope, IssuedKey, Pool, Run, Scenarios, StrategyDetail, StrategySummary, Tape, Timeline } from "./schemas.js";

// The only module that talks to /api/v1. Every reply is parsed with zod; a failure of any kind
// (network, HTTP, the API's own error, a reply of the wrong shape) comes back as one ApiError,
// never as a throw, so a screen can always say what went wrong.

export type Outcome<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const KEY_STORAGE = "cognis.key";

/** The part of the Web Storage API the key store uses, so tests can hand it a fake. */
export interface KeyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The signed-in key (SPEC.md MN-WEB-2): in memory, with sessionStorage as the only persisted
 * copy, so it ends with the tab and never reaches localStorage. A key an older build left in
 * localStorage is deleted, not read. Storage that throws (private mode) leaves memory only.
 */
export function keyStore(session: () => KeyStorage, legacy: () => KeyStorage): { get(): string | null; set(key: string | null): void } {
  let memory: string | null = null;
  const quietly = (f: () => void): void => {
    try {
      f();
    } catch {
      // Storage is off: memory is the only copy.
    }
  };
  quietly(() => legacy().removeItem(KEY_STORAGE));
  quietly(() => {
    memory = session().getItem(KEY_STORAGE);
  });
  return {
    get: () => memory,
    set: (key) => {
      memory = key;
      quietly(() => {
        if (key === null) session().removeItem(KEY_STORAGE);
        else session().setItem(KEY_STORAGE, key);
      });
    },
  };
}

export const apiKey = keyStore(
  () => window.sessionStorage,
  () => window.localStorage,
);

const failure = (code: string, message: string, fix?: string): Outcome<never> => ({ ok: false, error: fix === undefined ? { code, message } : { code, message, fix } });

async function call<T extends z.ZodType>(path: string, schema: T, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Outcome<z.output<T>>> {
  const key = apiKey.get();
  const headers: Record<string, string> = { accept: "application/json" };
  if (key !== null) headers["authorization"] = `Bearer ${key}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return failure("aborted", "cancelled");
    return failure("network", "Cognis did not answer.", "Check your connection and try again.");
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return failure("bad_reply", `The server sent something that is not JSON (HTTP ${String(res.status)}).`);
  }
  const shapeError = failure("bad_reply", "The server's reply did not have the expected shape.", "Reload the page; if it keeps happening, the web app and API versions differ.");
  const env = Envelope.safeParse(json);
  if (!env.success) return shapeError;
  if (!env.data.ok) {
    const err = ApiError.safeParse(env.data.error);
    return err.success ? { ok: false, error: err.data } : shapeError;
  }
  const data = schema.safeParse(env.data.data);
  return data.success ? { ok: true, data: data.data } : shapeError;
}

export const api = {
  devKey: () => call("/auth/dev", IssuedKey, { method: "POST" }),
  challenge: (address: string) => call("/auth/siws/challenge", Challenge, { method: "POST", body: { address } }),
  verify: (nonce: string, signature: string) => call("/auth/siws/verify", IssuedKey, { method: "POST", body: { nonce, signature } }),
  providers: (signal?: AbortSignal) => call("/auth/providers", z.object({ providers: z.array(z.string()) }), signal === undefined ? {} : { signal }),
  redeem: (ticket: string) => call("/auth/oauth/redeem", IssuedKey, { method: "POST", body: { ticket } }),

  tapes: (signal?: AbortSignal) => call("/tapes", z.array(Tape), signal === undefined ? {} : { signal }),
  pools: (signal?: AbortSignal) => call("/pools", z.array(Pool), signal === undefined ? {} : { signal }),
  strategies: (signal?: AbortSignal) => call("/strategies", z.array(StrategySummary), signal === undefined ? {} : { signal }),
  strategy: (ref: string, signal?: AbortSignal) => call(`/strategies/${encodeURIComponent(ref)}`, StrategyDetail, signal === undefined ? {} : { signal }),
  scenarios: (signal?: AbortSignal) => call("/scenarios", Scenarios, signal === undefined ? {} : { signal }),
  runs: (signal?: AbortSignal) => call("/runs", z.array(Run), signal === undefined ? {} : { signal }),
  run: (id: string, signal?: AbortSignal) => call(`/runs/${encodeURIComponent(id)}?detail=full`, Run, signal === undefined ? {} : { signal }),
  timeline: (id: string, signal?: AbortSignal) => call(`/runs/${encodeURIComponent(id)}/timeline`, Timeline, signal === undefined ? {} : { signal }),
  explain: (id: string, signal?: AbortSignal) => call(`/runs/${encodeURIComponent(id)}/explain`, z.array(z.string()), signal === undefined ? {} : { signal }),
  createScenario: (scenario: unknown) => call("/tools/create_scenario", z.object({ id: z.string(), version: z.number() }), { method: "POST", body: { scenario } }),
  stopRun: (run: string) => call("/tools/stop_run", Run, { method: "POST", body: { run } }),
  startRun: (body: { strategy: string; tape: string; scenario: string }) => call("/runs", Run, { method: "POST", body }),
  addKey: (label: string) => call("/keys", z.object({ key_id: z.string(), key: z.string(), note: z.string() }), { method: "POST", body: { label } }),
  revokeKey: (id: string) => call(`/keys/${encodeURIComponent(id)}`, z.unknown(), { method: "DELETE" }),
};
