import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { allowBy, callerOf, tooMany, type Allow } from "./traffic.js";

const ask = (path: string, headers: Record<string, string> = {}) => new Request(`https://cognis.test${path}`, { headers: { "cf-connecting-ip": "192.0.2.1", ...headers } });
/** Allows each caller `limit` requests. */
const counter = (limit: number): Allow & { seen: Map<string, number> } => {
  const seen = new Map<string, number>();
  return Object.assign(
    (who: string) => {
      seen.set(who, (seen.get(who) ?? 0) + 1);
      return Promise.resolve((seen.get(who) ?? 0) <= limit);
    },
    { seen },
  );
};

describe("traffic limits (MN-API-5)", () => {
  it("refuses sign-in past its own limit and says when to come back, while the rest of the site goes on", async () => {
    const signIn = counter(2);
    const all = counter(100);
    const path = "/api/v1/auth/siws/challenge";
    expect(await tooMany(ask(path), signIn, all)).toBeNull();
    expect(await tooMany(ask(path), signIn, all)).toBeNull();
    const no = await tooMany(ask(path), signIn, all);
    expect(no?.status).toBe(429);
    expect(no?.headers.get("retry-after")).toBe("60");
    expect(await no?.json()).toMatchObject({ ok: false, error: { code: "limit_reached" } });
    expect(await tooMany(ask("/api/v1/programs"), signIn, all)).toBeNull();
    expect(await tooMany(ask(path, { "cf-connecting-ip": "192.0.2.2" }), signIn, all)).toBeNull();
  });

  // Invariant: one caller gets exactly its limit, whatever others ask for in between.
  it("never lets one caller use up another's share", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 20 }), fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 100 }), async (limit, callers) => {
        const all = counter(limit);
        const passed = [0, 0, 0, 0];
        const sent = [0, 0, 0, 0];
        for (const n of callers) {
          sent[n] = (sent[n] ?? 0) + 1;
          if ((await tooMany(ask("/api/v1/venues", { "cf-connecting-ip": `192.0.2.${String(n)}` }), counter(0), all)) === null) passed[n] = (passed[n] ?? 0) + 1;
        }
        expect(passed).toEqual(sent.map((s) => Math.min(s, limit)));
      }),
    );
  });

  it("counts agents by key, never by an address they share, and never hands the key over", async () => {
    const a = await callerOf("/mcp", "Bearer secret-a", "192.0.2.1");
    expect(a).not.toBe(await callerOf("/mcp", "Bearer secret-b", "192.0.2.1"));
    expect(a).toBe(await callerOf("/mcp", "Bearer secret-a", "192.0.2.9"));
    expect(a).not.toContain("secret-a");
    expect(await callerOf("/api/v1/runs", "Bearer secret-a", "192.0.2.1")).toBe("address 192.0.2.1");
    expect(await callerOf("/mcp", null, null)).toBe("address unknown");
  });

  it("gives two agents at one address a share each", async () => {
    const all = counter(1);
    for (const key of ["a", "b"]) expect(await tooMany(ask("/mcp", { authorization: `Bearer ${key}` }), counter(0), all)).toBeNull();
    expect((await tooMany(ask("/mcp", { authorization: "Bearer a" }), counter(0), all))?.status).toBe(429);
  });

  it("never limits Telegram's webhook", async () => {
    expect(await tooMany(ask("/api/v1/telegram/webhook"), counter(0), counter(0))).toBeNull();
    expect((await tooMany(ask("/api/v1/telegram"), counter(0), counter(0)))?.status).toBe(429);
  });

  it("lets requests through when the counter is missing or fails, and refuses when it says so", async () => {
    expect(await allowBy(undefined)("x")).toBe(true);
    expect(await allowBy({ limit: () => Promise.reject(new Error("down")) })("x")).toBe(true);
    expect(await allowBy({ limit: ({ key }) => Promise.resolve({ success: key === "x" }) })("x")).toBe(true);
    expect(await allowBy({ limit: ({ key }) => Promise.resolve({ success: key === "x" }) })("y")).toBe(false);
  });
});
