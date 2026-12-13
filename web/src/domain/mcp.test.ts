import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CLIENTS, KEY_PLACEHOLDER, mcpUrl, urlConfig } from "./mcp.js";

// Invariant: every copied config points at the origin the page came from, at /mcp, with the
// key in a bearer header; never a placeholder host.

const originArb = fc.webUrl({ withQueryParameters: false, withFragments: false }).map((u) => new URL(u).origin);

describe("MCP client configs", () => {
  it("point at the page's own origin, at /mcp, for every client", () => {
    fc.assert(
      fc.property(originArb, fc.constantFrom("", "/", "//"), fc.string({ minLength: 1 }), (origin, slash, key) => {
        const url = mcpUrl(origin + slash);
        expect(url).toBe(`${origin}/mcp`);
        for (const c of CLIENTS) {
          const text = c.config(url, key);
          expect(text).toContain(JSON.stringify(url));
          expect(text).toContain(JSON.stringify(`Authorization: Bearer ${key}`).slice(1, -1).replace("Authorization: ", ""));
          expect(text).not.toContain("<your-worker>");
        }
      }),
    );
  });

  it("gives the home page and docs the live address", () => {
    const parsed: unknown = JSON.parse(urlConfig(mcpUrl("https://cognis.thrila.dev"), KEY_PLACEHOLDER));
    expect(parsed).toEqual({ mcpServers: { cognis: { url: "https://cognis.thrila.dev/mcp", headers: { Authorization: "Bearer YOUR_API_KEY" } } } });
  });
});
