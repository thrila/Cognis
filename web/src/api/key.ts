// The signed-in key, on its own so the public pages can ask "is someone signed in?" without
// loading the API client and its schemas.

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
