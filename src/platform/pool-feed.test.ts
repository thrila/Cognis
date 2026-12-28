import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { feedReason, PoolFeedError } from "./pool-feed.js";

// Invariant: any error that is not a PoolFeedError gets one fixed reason (error text, which
// could contain a URL or key, never reaches a caller); a PoolFeedError's own message is kept,
// cut to at most 120 characters.
describe("pool feed reasons", () => {
  it("keeps the fixed reason for unknown errors and clips a feed's own message", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(feedReason(new Error(text))).toBe("the feed could not be reached");
        const reason = feedReason(new PoolFeedError(text));
        expect(reason.length).toBeLessThanOrEqual(120);
        expect(text.startsWith(reason)).toBe(true);
      }),
      { numRuns: 400 },
    );
  });
  it("never repeats a URL from an unknown error", () => {
    expect(feedReason(new Error("https://secret.example/api?key=abc"))).toBe("the feed could not be reached");
    expect(feedReason("plain string")).toBe("the feed could not be reached");
  });
});
