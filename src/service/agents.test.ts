import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sqliteDb } from "../../test/sqlite-db.js";
import { newAccountRepository } from "../repository/accounts.js";
import { AgentRepository } from "../repository/agents.js";
import { AgentService, SEEN_EVERY_MS, UNNAMED } from "./agents.js";

const hello = (name: unknown, version: unknown = "1") => ({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name, version } } });
async function world() {
  const db = sqliteDb();
  const accounts = newAccountRepository(db);
  const people = [];
  for (const u of ["a", "b"]) {
    const [userId, keyId] = [`usr_${u.repeat(10)}`, `key_${u.repeat(10)}`];
    await accounts.createUserWithKey({ id: userId, walletPubkey: null, createdAt: 0 }, { id: keyId, userId, keyHash: u.repeat(64), label: u, createdAt: 0, revokedAt: null, expiresAt: null });
    people.push({ userId, keyId });
  }
  const clock = { at: 1_000, now: () => clock.at };
  const [a, b] = people;
  if (a === undefined || b === undefined) throw new Error("no people");
  return { a, b, clock, accounts, agents: new AgentService({ agents: new AgentRepository(db), clock }) };
}

describe("connected agents", () => {
  it("remembers a name from the greeting for every call after it, for that account only", async () => {
    const w = await world();
    expect(await w.agents.nameOf(w.a, { method: "tools/call" })).toBe(UNNAMED);
    expect(await w.agents.nameOf(w.a, hello("claude-code", "2.1"))).toBe("claude-code");
    w.clock.at += SEEN_EVERY_MS - 1;
    expect(await w.agents.nameOf(w.a, { method: "tools/call" })).toBe("claude-code");
    expect((await w.agents.list(w.a.userId))[0]).toEqual({ name: "claude-code", version: "2.1", first_seen_at: 1_000, last_seen_at: 1_000 });
    w.clock.at += 1;
    await w.agents.nameOf(w.a, { method: "tools/call" });
    expect((await w.agents.list(w.a.userId))[0]?.last_seen_at).toBe(1_000 + SEEN_EVERY_MS);
    // MN-AG-2.
    expect(await w.agents.nameOf(w.b, { method: "tools/call" })).toBe(UNNAMED);
    expect(await w.agents.list(w.b.userId)).toEqual([]);
  });
  it("takes the newest of two on one key, and forgets one whose key is off", async () => {
    const w = await world();
    await w.agents.nameOf(w.a, hello("codex"));
    w.clock.at += 5;
    await w.agents.nameOf(w.a, hello("cursor"));
    expect(await w.agents.nameOf(w.a, null)).toBe("cursor");
    expect((await w.agents.list(w.a.userId)).map((x) => x.name)).toEqual(["cursor", "codex"]);
    await w.accounts.revokeKey(w.a.userId, w.a.keyId, w.clock.at);
    expect(await w.agents.list(w.a.userId)).toEqual([]);
  });
  // MN-AG-1: whatever a client says, what is kept is one line of 1 to 60 characters, or nothing at all.
  it("keeps a short, plain name whatever it is told", async () => {
    const w = await world();
    for (const [said, kept] of [["x".repeat(60), 60], ["x".repeat(61), 60], ["🦊".repeat(61), 60]] as const) {
      expect(Array.from(await w.agents.nameOf(w.a, hello(said)))).toHaveLength(kept);
    }
    expect(await w.agents.nameOf(w.a, hello("  two\n lines\u0007 "))).toBe("two lines");
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.string({ unit: "binary", maxLength: 200 }), fc.anything()), async (name) => {
        const got = await w.agents.nameOf(w.a, hello(name));
        expect(Array.from(got).length).toBeGreaterThan(0);
        expect(Array.from(got).length).toBeLessThanOrEqual(60);
        expect(got).not.toMatch(/\p{Cc}/u);
      }),
    );
  });
});
