// The signed-in key, on its own so the public pages can ask "is someone signed in?" without
// loading the API client and its schemas.

const KEY_STORAGE = "cognis.key";

/** The part of the Web Storage API the key store uses, so tests can hand it a fake. */
export interface KeyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** How long this browser remembers a sign-in (owner, 2026-12-31). The server ends its half on its own (MN-WEB-2). */
export const REMEMBER_MS = 5 * 24 * 60 * 60_000;

/** What was kept, if it is whole and its time is not up. A date too far ahead is not one we wrote. */
function readKept(text: string | null, now: number): string | null {
  if (text === null) return null;
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return null; // From a build that kept the key alone, for good. Not used.
  }
  if (typeof kept !== "object" || kept === null || !("key" in kept) || !("until" in kept)) return null;
  const { key, until } = kept;
  return typeof key === "string" && key !== "" && typeof until === "number" && until > now && until <= now + REMEMBER_MS ? key : null;
}

/**
 * The signed-in key (SPEC.md MN-WEB-2): in memory, and in this browser for five days from signing in, so closing the
 * tab or the app does not sign anyone out. Every tab shares it. Storage that throws (private mode) leaves memory only.
 */
export function keyStore(store: () => KeyStorage, tab: () => KeyStorage, now: () => number): { get(): string | null; set(key: string | null): void; again(): void } {
  let memory: string | null = null;
  const quietly = (f: () => void): void => {
    try {
      f();
    } catch {
      // Storage is off: memory is the only copy.
    }
  };
  const set = (key: string | null): void => {
    memory = key;
    quietly(() => {
      if (key === null) store().removeItem(KEY_STORAGE);
      else store().setItem(KEY_STORAGE, JSON.stringify({ key, until: now() + REMEMBER_MS }));
    });
  };
  const read = (): void =>
    quietly(() => {
      const text = store().getItem(KEY_STORAGE);
      memory = readKept(text, now());
      if (memory === null && text !== null) store().removeItem(KEY_STORAGE);
    });
  read();
  quietly(() => {
    // A tab signed in under the build before this one stays signed in.
    const old = tab().getItem(KEY_STORAGE);
    tab().removeItem(KEY_STORAGE);
    if (memory === null && old !== null && old !== "") set(old);
  });
  return { get: () => memory, set, again: read };
}

export const apiKey = keyStore(
  () => window.localStorage,
  () => window.sessionStorage,
  () => Date.now(),
);

const heard = new Set<() => void>();
export const keyChanges = {
  subscribe: (f: () => void): (() => void) => {
    heard.add(f);
    return () => heard.delete(f);
  },
  tell: (): void => {
    for (const f of heard) f();
  },
};

// Signed in or out in another tab: this one follows.
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY_STORAGE && e.key !== null) return;
    apiKey.again();
    keyChanges.tell();
  });
