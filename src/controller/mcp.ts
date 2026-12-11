import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { GUIDE } from "../service/guide.js";
import { jsonSafe } from "../service/views.js";
import { OPERATIONS, type OpContext } from "./operations.js";

// MCP over Streamable HTTP, stateless: each request builds a server with every operation as a
// tool, answers, and is gone. Schema validation uses the cfworker provider because Workers
// forbid the code generation Ajv relies on.

const text = (value: unknown) => [{ type: "text" as const, text: JSON.stringify(value) }];

export function newMcpServer(ctx: OpContext): McpServer {
  const server = new McpServer({ name: "cognis", version: "0.1.0" }, { jsonSchemaValidator: new CfWorkerJsonSchemaValidator(), instructions: "Call get_guide first." });
  for (const op of OPERATIONS) {
    server.registerTool(op.name, { description: op.description, inputSchema: op.wire }, async (args: unknown) => {
      const agent = server.server.getClientVersion()?.name ?? ctx.agent;
      const r = await op.call({ ...ctx, agent }, args);
      const quota = text({ quota: await ctx.services.runs.quota(ctx.caller.keyId) });
      return r.ok ? { content: [...text(jsonSafe(r.value)), ...quota] } : { isError: true, content: [...text({ error: r.error }), ...quota] };
    });
  }
  server.registerResource("guide", "cognis://guide", { mimeType: "text/markdown", description: "How to use Cognis" }, (uri) =>
    Promise.resolve({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE }] }),
  );
  return server;
}

export async function handleMcp(request: Request, ctx: OpContext): Promise<Response> {
  const server = newMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true }); // no sessionIdGenerator: stateless
  await server.connect(transport);
  return transport.handleRequest(request);
}
