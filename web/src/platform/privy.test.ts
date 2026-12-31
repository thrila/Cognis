import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cameBack } from "./privy.js";

describe("coming back from Google or X", () => {
  const full = { privy_oauth_code: "c", privy_oauth_state: "s", privy_oauth_provider: "google" };
  it("is seen on the page they left from, whatever else its address holds", () => {
    expect(cameBack(`?next=%2Fapp%2Fdesk&${new URLSearchParams(full).toString()}`)).toBe(true);
    expect(cameBack("?next=%2Fapp%2Fdesk")).toBe(false);
    expect(cameBack("")).toBe(false);
  });
  // Invariant: true exactly when all three parts are there and none is empty.
  it("needs all three parts", () => {
    const part = fc.option(fc.string(), { nil: undefined });
    fc.assert(
      fc.property(part, part, part, (code, state, provider) => {
        const q = new URLSearchParams();
        for (const [k, v] of [["privy_oauth_code", code], ["privy_oauth_state", state], ["privy_oauth_provider", provider]] as const) if (v !== undefined) q.set(k, v);
        expect(cameBack(`?${q.toString()}`)).toBe([code, state, provider].every((v) => v !== undefined && v !== ""));
      }),
    );
  });
});
