import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { agentKnownAs, AGENTS, askFor, KEY_PLACEHOLDER, mcpUrl, urlConfig } from "./agents.js";

describe("connecting an agent", () => {
  // Invariant: what is copied carries this server's address and this key, and JSON stays JSON.
  it("fills in the address and the key for every agent", () => {
    fc.assert(
      fc.property(fc.webAuthority(), fc.stringMatching(/^cg_[A-Za-z0-9_-]{8,40}$/), (host, key) => {
        const url = mcpUrl(`https://${host}//`);
        expect(url).toBe(`https://${host}/mcp`);
        for (const a of AGENTS) {
          const text = a.text(url, key);
          expect(text).toContain(`Bearer ${key}`);
          expect(text).toContain(url);
          if (text.startsWith("{")) expect(() => void JSON.parse(text)).not.toThrow();
        }
      }),
    );
  });
  it("MN-WEB-7: never asks an agent to go live", () => {
    expect(askFor("  Buy dips. ")).toMatch(/^Use the Cognis tools\. Buy dips\.\n/);
    expect(askFor("x")).toContain("on paper only. Do not start anything live.");
  });
  it("gives the home page and docs the live address", () => {
    const parsed: unknown = JSON.parse(urlConfig(mcpUrl("https://cognislabs.xyz"), KEY_PLACEHOLDER));
    expect(parsed).toEqual({ mcpServers: { cognis: { url: "https://cognislabs.xyz/mcp", headers: { Authorization: "Bearer YOUR_API_KEY" } } } });
  });
  it("knows the agents it helps set up, and shows any other by its own name", () => {
    expect(["claude-code", "claude-ai", "Anthropic/Toolbox", "codex-mcp-client", "cursor-vscode", "gemini-cli-mcp-client", "my-bot"].map((n) => agentKnownAs(n).name)).toEqual(["Claude Code", "Claude", "Claude", "Codex", "Cursor", "Gemini", "my-bot"]);
    fc.assert(fc.property(fc.string({ minLength: 1 }), (n) => agentKnownAs(n).mark !== "mcp" || agentKnownAs(n).name === n));
  });
});
