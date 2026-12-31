import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { keyStore, type KeyStorage } from "./client.js";
import { REMEMBER_MS } from "./key.js";

// MN-WEB-2: a sign-in is remembered for five days and no longer, and get() is always the last key set (or null).

class FakeStorage implements KeyStorage {
  readonly items = new Map<string, string>();
  constructor(readonly broken = false) {}
  getItem(k: string): string | null {
    if (this.broken) throw new Error("storage off");
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.broken) throw new Error("storage off");
    this.items.set(k, v);
  }
  removeItem(k: string): void {
    if (this.broken) throw new Error("storage off");
    this.items.delete(k);
  }
}
const DAY = 24 * 60 * 60_000;
const keyArb = fc.option(fc.string({ minLength: 1 }), { nil: null });

describe("the API key store", () => {
  it("returns the last key set with storage on or off, and a new page has it until five days are up", () => {
    fc.assert(
      fc.property(fc.array(keyArb, { maxLength: 20 }), fc.boolean(), fc.nat({ max: 1e13 }), fc.nat({ max: 10 * DAY }), (keys, broken, start, later) => {
        const [kept, tab] = [new FakeStorage(broken), new FakeStorage()];
        const store = keyStore(() => kept, () => tab, () => start);
        let last: string | null = null;
        for (const k of keys) {
          store.set(k);
          last = k;
          expect(store.get()).toBe(last);
        }
        const next = keyStore(() => kept, () => tab, () => start + later);
        expect(next.get()).toBe(broken || later >= REMEMBER_MS ? null : last);
        expect(tab.items.size).toBe(0);
      }),
    );
    expect(REMEMBER_MS).toBe(5 * DAY);
  });
  it("uses nothing it did not write, and clears it away", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.constant(JSON.stringify({ key: "cg_x", until: 1e15 })), fc.constant(JSON.stringify({ key: "cg_x", until: "soon" }))), (text) => {
        const kept = new FakeStorage();
        kept.items.set("cognis.key", text);
        expect(keyStore(() => kept, () => new FakeStorage(), () => 5).get()).toBeNull();
        expect(kept.items.size).toBe(0);
      }),
    );
  });
  it("keeps a tab signed in that was signed in before this build", () => {
    const [kept, tab] = [new FakeStorage(), new FakeStorage()];
    tab.items.set("cognis.key", "cg_old");
    expect(keyStore(() => kept, () => tab, () => 0).get()).toBe("cg_old");
    expect(tab.items.size).toBe(0);
    expect(keyStore(() => kept, () => tab, () => DAY).get()).toBe("cg_old");
  });
  it("follows another tab that signs out", () => {
    const [kept, tab] = [new FakeStorage(), new FakeStorage()];
    const [a, b] = [keyStore(() => kept, () => tab, () => 0), keyStore(() => kept, () => tab, () => 0)];
    a.set("cg_a");
    b.again();
    expect(b.get()).toBe("cg_a");
    a.set(null);
    b.again();
    expect(b.get()).toBeNull();
  });
});
