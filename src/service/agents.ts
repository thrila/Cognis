import { z } from "zod";
import type { Clock } from "../platform/clock.js";
import type { AgentRepository } from "../repository/agents.js";
import type { Caller } from "./auth.js";

// Which agents are connected (SPEC.md "Connected agents"). MCP is stateless here: an agent gives its
// name once, when it connects, so it is kept with the key it came with and read back on every call after.
// The name is what the agent says of itself. It is shown, and never decides what anyone may do.

export const MOST_AGENTS = 20;
/** A busy agent is written down once in this long, not on every call. */
export const SEEN_EVERY_MS = 60_000;
export const UNNAMED = "mcp";

/** Shown to people: one line, no control characters, not empty, not long. */
const said = (most: number) =>
  z
    .string()
    .transform((s) => s.replace(/[\p{C}\s]+/gu, " ").trim())
    .transform((s) => Array.from(s).slice(0, most).join("").trim())
    .refine((s) => s !== "");
const Hello = z.object({ method: z.literal("initialize"), params: z.object({ clientInfo: z.object({ name: said(60), version: said(30).nullable().catch(null) }) }) });

export interface SeenAgent {
  name: string;
  version: string | null;
  first_seen_at: number;
  last_seen_at: number;
}

export class AgentService {
  constructor(private readonly d: { agents: AgentRepository; clock: Clock }) {}

  /** The name to log a request under. `message` is the request as it came: only a greeting says who is asking. */
  async nameOf(caller: Caller, message: unknown): Promise<string> {
    const hello = Hello.safeParse(message);
    const now = this.d.clock.now();
    if (hello.success) {
      const { name, version } = hello.data.params.clientInfo;
      await this.d.agents.see({ userId: caller.userId, keyId: caller.keyId, name, version, firstSeenAt: now, lastSeenAt: now });
      return name;
    }
    const known = await this.d.agents.latest(caller.keyId);
    if (known === null) return UNNAMED;
    if (now - known.lastSeenAt >= SEEN_EVERY_MS) await this.d.agents.touch(caller.keyId, known.name, now);
    return known.name;
  }

  async list(userId: string): Promise<SeenAgent[]> {
    return (await this.d.agents.list(userId, MOST_AGENTS)).map((a) => ({ name: a.name, version: a.version, first_seen_at: a.firstSeenAt, last_seen_at: a.lastSeenAt }));
  }
}
