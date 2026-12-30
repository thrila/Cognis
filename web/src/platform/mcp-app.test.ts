import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hear } from "./mcp-app";

const rpc = (m: object) => ({ jsonrpc: "2.0", ...m });

describe("what the chat says to the card", () => {
  it("takes the answer to its own hello, and no other", () => {
    expect(hear(rpc({ id: 1, result: { hostContext: { theme: "dark" } } }), 1)).toEqual({ kind: "ready", theme: "dark", tool: null, canSay: false });
    expect(hear(rpc({ id: 1, result: { hostContext: { toolInfo: { tool: { name: "sweep_playbook" } } } } }), 1)).toEqual({ kind: "ready", theme: null, tool: "sweep_playbook", canSay: false });
    expect(hear(rpc({ id: 2, result: { hostContext: { theme: "dark" } } }), 1)).toEqual({ kind: "nothing" });
    expect(hear(rpc({ id: 1, result: {} }), 1)).toEqual({ kind: "ready", theme: null, tool: null, canSay: false });
  });
  it("offers to put words in the chat only where the chat takes them", () => {
    expect(hear(rpc({ id: 1, result: { hostCapabilities: { message: {}, openLinks: {} } } }), 1)).toMatchObject({ kind: "ready", canSay: true });
    expect(hear(rpc({ id: 1, result: { hostCapabilities: { openLinks: {} } } }), 1)).toMatchObject({ kind: "ready", canSay: false });
    expect(hear(rpc({ id: 1, result: { hostCapabilities: 7 } }), 1)).toMatchObject({ kind: "ready", canSay: false });
  });
  it("reads a tool result with its hidden data", () => {
    const h = hear(rpc({ method: "ui/notifications/tool-result", params: { content: [{ type: "text", text: "{}" }], _meta: { "cognis/card": { kind: "x" } } } }), 1);
    expect(h).toMatchObject({ kind: "result", result: { _meta: { "cognis/card": { kind: "x" } } } });
  });
  it("answers a ping and a goodbye, and follows the theme", () => {
    expect(hear(rpc({ id: "a", method: "ping" }), 1)).toEqual({ kind: "answer", id: "a" });
    expect(hear(rpc({ id: 9, method: "ui/resource-teardown", params: {} }), 1)).toEqual({ kind: "answer", id: 9 });
    expect(hear(rpc({ method: "ui/notifications/host-context-changed", params: { theme: "light" } }), 1)).toEqual({ kind: "theme", theme: "light" });
  });
  it("never throws, whatever arrives", () => {
    fc.assert(fc.property(fc.anything(), fc.option(fc.constantFrom("ping", "ui/notifications/tool-result", "ui/notifications/host-context-changed"), { nil: undefined }), (x, method) => void hear(rpc({ method, params: x, id: 1, result: x }), 1)));
    fc.assert(fc.property(fc.anything(), (x) => void hear(x, 1)));
  });
});
