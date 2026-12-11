import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { admit, DEDUPE_WINDOW_MS, emptyNotify, foreignLinks, HOUR_MS, HOURLY_LIMIT, URGENT_HOURLY_LIMIT, type NotifyState } from "./notify.js";

// Reference model: every admitted notification is remembered with its time; the limits are
// checked against that full history, not against the pruned state admit keeps.
describe("notification admission (MN-NT-3)", () => {
  const hits = { hourly: false, urgent_hourly: false };
  it("never admits more than 20 an hour or 5 urgent an hour, and merges a dedupe_key for 30 minutes", () => {
    const step = fc.record({
      // Mostly bursts, so the hourly limits are actually reached; sometimes long gaps.
      wait: fc.oneof({ arbitrary: fc.integer({ min: 0, max: 60_000 }), weight: 6 }, { arbitrary: fc.integer({ min: 0, max: 40 * 60_000 }), weight: 1 }),
      urgent: fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 }),
      key: fc.oneof({ arbitrary: fc.constant(null), weight: 4 }, { arbitrary: fc.constantFrom("a", "b", "c"), weight: 1 }),
    });
    fc.assert(
      fc.property(fc.array(step, { minLength: 10, maxLength: 80, size: "max" }), (steps) => {
        let s: NotifyState = emptyNotify();
        let now = 0;
        const admitted: { at: number; urgent: boolean; id: string; key: string | null }[] = [];
        steps.forEach((st, i) => {
          now += st.wait;
          const id = `n${i}`;
          const { state, outcome } = admit(s, { id, dedupeKey: st.key, urgent: st.urgent, now });
          s = state;
          const inHour = admitted.filter((a) => a.at > now - HOUR_MS);
          const first = st.key === null ? undefined : admitted.find((a) => a.key === st.key && a.at > now - DEDUPE_WINDOW_MS);
          if (first !== undefined) {
            expect(outcome).toEqual({ kind: "merged", id: first.id });
            return;
          }
          const allowed = inHour.length < HOURLY_LIMIT && (!st.urgent || inHour.filter((a) => a.urgent).length < URGENT_HOURLY_LIMIT);
          expect(outcome.kind).toBe(allowed ? "new" : "rate_limit");
          if (outcome.kind === "rate_limit") {
            expect(outcome.retryAt).toBeGreaterThan(now);
            hits[outcome.limit] = true;
          }
          if (outcome.kind === "new") admitted.push({ at: now, urgent: st.urgent, id, key: st.key });
        });
      }),
    );
    // The property was exercised at both limits, not only below them.
    expect(hits).toEqual({ hourly: true, urgent_hourly: true });
  });

  it("drops a refused call and lets the next one in once the hour moves on", () => {
    let s = emptyNotify();
    for (let i = 0; i < URGENT_HOURLY_LIMIT; i += 1) s = admit(s, { id: `u${i}`, dedupeKey: null, urgent: true, now: i }).state;
    const refused = admit(s, { id: "x", dedupeKey: "k", urgent: true, now: 10 });
    expect(refused.outcome).toEqual({ kind: "rate_limit", limit: "urgent_hourly", retryAt: HOUR_MS });
    // The refused call left no dedupe entry: the same key is a new notification later.
    expect(admit(refused.state, { id: "y", dedupeKey: "k", urgent: false, now: 11 }).outcome).toEqual({ kind: "new", id: "y" });
    expect(admit(refused.state, { id: "z", dedupeKey: null, urgent: true, now: HOUR_MS + 1 }).outcome.kind).toBe("new");
  });
});

describe("link check (MN-NT-4)", () => {
  it("allows plain text and Cognis links, and flags every other link a chat app would follow", () => {
    const host = "cognis.example";
    expect(foreignLinks("BONK/SOL matches my entry rule, liquidity $82.5k (+12.3%)", host)).toEqual([]);
    expect(foreignLinks("see https://cognis.example/runs/run_x and app.cognis.example", host)).toEqual([]);
    expect(foreignLinks("go to https://evil.example/x now", host)).toEqual(["https://evil.example/x"]);
    expect(foreignLinks("claim at www.Evil.io", host)).toEqual(["www.Evil.io"]);
    expect(foreignLinks("dm evil.com", host)).toEqual(["evil.com"]);
    expect(foreignLinks("http://cognis.example.evil.io/", host)).toEqual(["http://cognis.example.evil.io/"]);
    expect(foreignLinks("HTTPS://EVIL.EXAMPLE:8443/a", host)).toEqual(["HTTPS://EVIL.EXAMPLE:8443/a"]);
  });
});
