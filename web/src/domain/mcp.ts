// MCP client configs, built from the origin the page is served from, so a copied config points
// at this deployment (cognis.thrila.dev live, 127.0.0.1 in development), never a placeholder.

export const KEY_PLACEHOLDER = "YOUR_API_KEY";

export const mcpUrl = (origin: string): string => `${origin.replace(/\/+$/, "")}/mcp`;

export interface McpClient {
  readonly name: string;
  readonly file: string;
  readonly config: (url: string, key: string) => string;
}

/** The config for clients that speak Streamable HTTP themselves (Claude Code, Cursor, ...). */
export const urlConfig = (url: string, key: string): string =>
  JSON.stringify({ mcpServers: { cognis: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);

export const CLIENTS: readonly McpClient[] = [
  {
    name: "Claude Desktop",
    file: "claude_desktop_config.json",
    config: (url, key) => JSON.stringify({ mcpServers: { cognis: { command: "npx", args: ["mcp-remote", url, "--header", `Authorization: Bearer ${key}`] } } }, null, 2),
  },
  { name: "Cursor", file: ".cursor/mcp.json", config: urlConfig },
  {
    name: "OpenAI-compatible",
    file: "tools",
    config: (url, key) => JSON.stringify({ type: "mcp", server_label: "cognis", server_url: url, headers: { Authorization: `Bearer ${key}` } }, null, 2),
  },
];
