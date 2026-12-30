import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pageFor, type Files } from "./pages.js";

const asked: { url: string; method: string; headers: Record<string, string> }[] = [];
const files: Files = {
  fetch: (url, init) => {
    asked.push({ url, ...init });
    return Promise.resolve(new Response("shell", { headers: { "content-type": "text/html" } }));
  },
};
const ask = (path: string, init?: RequestInit): Promise<Response | null> => pageFor(new Request(`https://cognis.test${path}`, init), files);

describe("an address that is not a file", () => {
  // MN-WEB-9: nothing is ever answered with a page, or may be kept, under a built file's name.
  it("is a 404 nobody keeps, when it is a file's", async () => {
    const name = fc.webPath().filter((p) => p.length > 1);
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("/assets", "/brand", "/venues", "/film"), name, async (dir, rest) => {
        const at = new URL(`https://cognis.test${dir}${rest}`).pathname;
        fc.pre(at.startsWith(`${dir}/`));
        const r = await ask(at);
        expect([r?.status, r?.headers.get("cache-control")]).toEqual([404, "no-store"]);
        expect(r?.headers.get("content-type")).toBe("text/plain");
      }),
    );
    expect((await ask("/favicon.ico"))?.status).toBe(404);
  });
  it("is the app's shell otherwise, asked for the way the visitor asked", async () => {
    for (const path of ["/app", "/app/desk", "/app/markets/BRK.B", "/u/some.one", "/nope", "/filmed", "/apis", "/app/api/x", "/app/assets/x", "/some.one/else"]) {
      asked.length = 0;
      expect(await (await ask(`${path}?a=1`, { headers: { "if-none-match": '"x"' } }))?.text(), path).toBe("shell");
      expect(asked).toMatchObject([{ url: "https://cognis.test/shell", method: "GET", headers: { "if-none-match": '"x"' } }]);
    }
    await ask("/app", { method: "HEAD" });
    expect(asked.at(-1)?.method).toBe("HEAD");
  });
  it("is left to the server when it is the server's", async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom("/api", "/mcp", "/admin"), fc.webPath(), fc.constantFrom("GET", "POST"), async (root, rest, method) => {
      const at = new URL(`https://cognis.test${root}${rest}`).pathname;
      fc.pre(at === root || at.startsWith(`${root}/`));
      expect(await ask(at, { method })).toBeNull();
    }));
  });
  it("takes no changes, and says so when there are no files at all", async () => {
    const r = await ask("/app", { method: "POST" });
    expect([r?.status, r?.headers.get("allow")]).toEqual([405, "GET, HEAD"]);
    expect((await pageFor(new Request("https://cognis.test/app"), undefined))?.status).toBe(404);
  });
});
