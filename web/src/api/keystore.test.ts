import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { keyStore, type KeyStorage } from "./client.js";

// MN-WEB-2: the API key is never written to localStorage; sessionStorage holds the only
// persisted copy, and what get() returns is always the last key set (or null).

class FakeStorage implements KeyStorage {
  readonly items = new Map<string, string>();
  writes = 0;
  constructor(readonly broken = false) {}
  getItem(k: string): string | null {
    if (this.broken) throw new Error("storage off");
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.broken) throw new Error("storage off");
    this.writes += 1;
    this.items.set(k, v);
  }
  removeItem(k: string): void {
    if (this.broken) throw new Error("storage off");
    this.items.delete(k);
  }
}

const keyArb = fc.option(fc.string({ minLength: 1 }), { nil: null });

describe("the API key store", () => {
  it("never writes localStorage, and returns the last key set, with storage on or off", () => {
    fc.assert(
      fc.property(fc.array(keyArb, { maxLength: 20 }), fc.boolean(), (keys, broken) => {
        const session = new FakeStorage(broken);
        const legacy = new FakeStorage();
        const store = keyStore(() => session, () => legacy);
        let last: string | null = null;
        for (const k of keys) {
          store.set(k);
          last = k;
          expect(store.get()).toBe(last);
        }
        expect(legacy.writes).toBe(0);
        if (!broken) expect(session.items.get("cognis.key") ?? null).toBe(last);
        // A fresh page in the same tab picks the key up from sessionStorage.
        if (!broken) expect(keyStore(() => session, () => legacy).get()).toBe(last);
      }),
    );
  });

  it("deletes a key an older build left in localStorage instead of using it", () => {
    const legacy = new FakeStorage();
    legacy.items.set("cognis.key", "cg_old");
    const store = keyStore(() => new FakeStorage(), () => legacy);
    expect(store.get()).toBeNull();
    expect(legacy.items.has("cognis.key")).toBe(false);
  });
});
