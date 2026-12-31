import type { MarkName } from "./agent-marks.js";

// The agents Cognis works with: how each is connected, and what to ask it. The address comes from
// the page, so what is copied points at this server and never at a placeholder.

export const KEY_PLACEHOLDER = "YOUR_API_KEY";
export const mcpUrl = (origin: string): string => `${origin.replace(/\/+$/, "")}/mcp`;

/** For clients that take an address in a JSON file. */
export const urlConfig = (url: string, key: string): string => JSON.stringify({ mcpServers: { cognis: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);

/** What Claude's "Add custom connector" asks for. */
export const connectorText = (url: string, key: string): string => `Name       Cognis\nAddress    ${url}\nSign-in    API key\nHeader     Authorization\nValue      Bearer ${key}`;

export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly mark: MarkName;
  /** Where the text goes, as an instruction. */
  readonly where: string;
  readonly text: (url: string, key: string) => string;
}

export const AGENTS: readonly Agent[] = [
  { id: "claude-code", name: "Claude Code", mark: "claude", where: "Run this in a terminal", text: (url, key) => `claude mcp add --transport http cognis ${url} --header "Authorization: Bearer ${key}"` },
  {
    id: "claude",
    name: "Claude chat",
    mark: "claude",
    // A connector, not a local bridge: charts are only sure to be drawn in the chat this way.
    where: "In Claude: Settings, Connectors, Add custom connector",
    text: connectorText,
  },
  { id: "codex", name: "Codex", mark: "codex", where: "Add this to ~/.codex/config.toml", text: (url, key) => `[mcp_servers.cognis]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${key}" }` },
  { id: "cursor", name: "Cursor", mark: "cursor", where: "Add this to ~/.cursor/mcp.json", text: urlConfig },
  { id: "gemini", name: "Gemini CLI", mark: "gemini", where: "Run this in a terminal", text: (url, key) => `gemini mcp add --transport http cognis ${url} --header "Authorization: Bearer ${key}"` },
  { id: "other", name: "Any other", mark: "mcp", where: "Use this in any agent that speaks MCP over HTTP", text: urlConfig },
];

export const ASKS: readonly { readonly label: string; readonly text: string }[] = [
  { label: "Build one for me", text: "Build a strategy that buys dips in BTC, ETH and SOL while they trend up. Risk half a percent a trade." },
  { label: "Improve mine", text: "Look at my newest strategy, find where it loses money, and try to fix that." },
  { label: "Check my runs", text: "Tell me how my running strategies are doing, and whether any is close to a limit." },
];

/** What is copied: the wish, and the order Cognis expects things in. Going live stays with the person. */
export const askFor = (wish: string): string =>
  `Use the Cognis tools. ${wish.trim()}\n\nBefore you suggest trading anything, backtest it and validate it, and tell me plainly if it fails. If it passes, start it on paper only. Do not start anything live.`;

/** What an agent calls itself when it connects, as people know it. The name is its own word, so an unknown one is shown as it is. */
export function agentKnownAs(name: string): { readonly name: string; readonly mark: MarkName } {
  const n = name.toLowerCase();
  if (/claude[-_ ]?code/.test(n)) return { name: "Claude Code", mark: "claude" };
  if (n.includes("claude") || n.includes("anthropic")) return { name: "Claude", mark: "claude" };
  if (n.includes("codex")) return { name: "Codex", mark: "codex" };
  if (n.includes("cursor")) return { name: "Cursor", mark: "cursor" };
  if (n.includes("gemini")) return { name: "Gemini", mark: "gemini" };
  return { name, mark: "mcp" };
}
