import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { InboxItem } from "../api/schemas.js";
import { leadsTo, MOST, news } from "./toasts.js";

const item = (over: Partial<InboxItem> = {}): InboxItem => ({ id: "a", source: "alert", agent: null, severity: "notable", title: "SOL broke out", body: "", links: null, count: 1, created_at: 1, read: false, label: null, ...over });
const inboxArb = fc.uniqueArray(fc.record({ id: fc.string({ maxLength: 3 }), count: fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }), created_at: fc.nat({ max: Number.MAX_SAFE_INTEGER }), read: fc.boolean() }), { selector: (x) => x.id, maxLength: 12 }).map((all) => all.map((x) => item(x)));

describe("news for someone with the app open", () => {
  it("says nothing about what was there before, then each new thing once, and again when it repeats", () => {
    const first = news(null, [item()]);
    expect(first.show).toEqual([]);
    const second = news(first.seen, [item({ id: "b", created_at: 2 }), item()]);
    expect(second.show.map((n) => n.id)).toEqual(["b"]);
    expect(news(second.seen, [item({ id: "b" }), item()]).show).toEqual([]);
    expect(news(second.seen, [item({ id: "b", count: 2 })]).show.map((n) => n.id)).toEqual(["b"]);
    expect(news(first.seen, [item({ id: "c", read: true })]).show).toEqual([]);
  });
  // Invariant: whatever comes in, never more than MOST, never a read one, the newest first, and never the same twice.
  it("never floods, and never repeats itself", () => {
    fc.assert(
      fc.property(inboxArb, inboxArb, (before, now) => {
        const a = news(null, before);
        const b = news(a.seen, now);
        expect(a.show).toEqual([]);
        expect(b.show.length).toBeLessThanOrEqual(MOST);
        expect(b.show.every((n) => !n.read && n.count > (a.seen.get(n.id) ?? 0))).toBe(true);
        expect(b.show.map((n) => n.created_at)).toEqual(b.show.map((n) => n.created_at).sort((x, y) => y - x));
        expect(news(b.seen, now).show).toEqual([]);
        expect(news(b.seen, before).show).toEqual([]);
      }),
    );
  });
  it("leads to the run, else the market, else nowhere", () => {
    expect([item({ links: { run: "r", market: "SOL" } }), item({ links: { market: "SOL" } }), item({ links: {} }), item()].map(leadsTo)).toEqual(["/app/runs/r", "/app/markets/SOL", null, null]);
  });
});
