import { z } from "zod";

// The page's side of MCP Apps (2026-01-26): JSON-RPC with the chat that shows us, over
// postMessage. We take the theme and one tool result; we ask only for our size, to open links and,
// when the person presses a button, to put words in the chat. We never call a tool (MN-LC-4).

const VERSION = "2026-01-26";
const Message = z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(), method: z.string().optional(), params: z.unknown().optional(), result: z.unknown().optional() });
const HostContext = z.object({ theme: z.enum(["light", "dark"]).optional(), toolInfo: z.object({ tool: z.object({ name: z.string() }) }).optional().catch(undefined) });
const Initialized = z.object({ hostContext: HostContext.optional(), hostCapabilities: z.looseObject({ message: z.unknown().optional() }).optional().catch(undefined) });
const ToolResult = z.object({ isError: z.boolean().optional(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]), _meta: z.record(z.string(), z.unknown()).optional() });
export type ToolResult = z.infer<typeof ToolResult>;

export type Heard = { kind: "theme"; theme: "light" | "dark" } | { kind: "ready"; theme: "light" | "dark" | null; tool: string | null; canSay: boolean } | { kind: "result"; result: ToolResult } | { kind: "cancelled" } | { kind: "answer"; id: string | number } | { kind: "nothing" };

/** What a message from the chat means. Anything not understood is nothing. */
export function hear(data: unknown, initId: number): Heard {
  const m = Message.safeParse(data);
  if (!m.success) return { kind: "nothing" };
  const { id, method, params, result } = m.data;
  if (method === undefined) {
    if (id !== initId) return { kind: "nothing" };
    const r = Initialized.safeParse(result);
    return r.success ? { kind: "ready", theme: r.data.hostContext?.theme ?? null, tool: r.data.hostContext?.toolInfo?.tool.name ?? null, canSay: (r.data.hostCapabilities?.message ?? null) !== null } : { kind: "nothing" };
  }
  if (method === "ui/notifications/tool-result") {
    const r = ToolResult.safeParse(params);
    return r.success ? { kind: "result", result: r.data } : { kind: "nothing" };
  }
  if (method === "ui/notifications/tool-cancelled") return { kind: "cancelled" };
  if (method === "ui/notifications/host-context-changed") {
    const r = HostContext.safeParse(params);
    return r.success && r.data.theme !== undefined ? { kind: "theme", theme: r.data.theme } : { kind: "nothing" };
  }
  return (method === "ping" || method === "ui/resource-teardown") && id !== undefined ? { kind: "answer", id } : { kind: "nothing" };
}

export function joinChat(on: { theme: (t: "light" | "dark") => void; tool: (name: string) => void; canSay: () => void; result: (r: ToolResult) => void; cancelled: () => void }): { openLink: (url: string) => void; say: (text: string) => void; resize: () => void } {
  let next = 1;
  // The chat's origin is not known to us; nothing sent here is private to the person.
  const send = (m: object): void => window.parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
  const ask = (method: string, params: unknown): number => {
    const id = next;
    next += 1;
    send({ id, method, params });
    return id;
  };
  const size = (): void => send({ method: "ui/notifications/size-changed", params: { width: document.documentElement.scrollWidth, height: Math.ceil(document.body.getBoundingClientRect().height) } });
  let init = -1;
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const h = hear(e.data, init);
    if (h.kind === "ready") {
      if (h.theme !== null) on.theme(h.theme);
      if (h.tool !== null) on.tool(h.tool);
      if (h.canSay) on.canSay();
      send({ method: "ui/notifications/initialized", params: {} });
      new ResizeObserver(size).observe(document.body);
      size();
    } else if (h.kind === "theme") on.theme(h.theme);
    else if (h.kind === "result") on.result(h.result);
    else if (h.kind === "cancelled") on.cancelled();
    else if (h.kind === "answer") send({ id: h.id, result: {} });
  });
  init = ask("ui/initialize", { protocolVersion: VERSION, appInfo: { name: "Cognis", version: "1.0.0" }, appCapabilities: {} });
  return { openLink: (url) => void ask("ui/open-link", { url }), say: (text) => void ask("ui/message", { role: "user", content: [{ type: "text", text }] }), resize: size };
}
