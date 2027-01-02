import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { cameFrom, deviceOf, newVisits, type Browser } from "./visit.js";

// SPEC.md "Growth numbers": one small request a page, nothing when asked not to be tracked.

const Sent = z.strictObject({ page: z.string(), source: z.string(), device: z.enum(["phone", "tablet", "desktop"]) });

const fake = (over: Partial<Browser> = {}) => {
  const sent: z.infer<typeof Sent>[] = [];
  const kept = new Map<string, string>();
  const browser: Browser = {
    optedOut: false,
    search: "",
    referrer: "",
    host: "cognislabs.xyz",
    coarse: false,
    width: 1200,
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) },
    send: (url, body) => {
      expect(url).toBe("/api/v1/visit");
      sent.push(Sent.parse(JSON.parse(body)));
    },
    ...over,
  };
  return { sent, kept, browser };
};

const paths = fc.array(fc.constantFrom("/", "/docs", "/app", "/app/desk", "/app/growth"), { maxLength: 12 });

describe("visit counting", () => {
  // MN-GR-4: a browser that asks not to be tracked sends nothing, keeps nothing and names no source.
  it("does nothing at all for a browser that asks not to be tracked", () => {
    fc.assert(
      fc.property(paths, fc.webUrl(), (visited, referrer) => {
        const f = fake({ optedOut: true, referrer });
        const v = newVisits(() => f.browser);
        for (const p of visited) v.visit(p);
        expect([f.sent, f.kept.size, v.firstSource()]).toEqual([[], 0, undefined]);
      }),
    );
  });

  // Invariant: one request per change of page, each with the source the tab first had.
  it("sends once for each page opened, with the first source throughout", () => {
    fc.assert(
      fc.property(paths, fc.domain(), fc.boolean(), (visited, later, shut) => {
        const broken = { getItem: () => { throw new Error("shut"); }, setItem: () => { throw new Error("shut"); } };
        const f = fake({ search: "?utm_source=first", ...(shut ? { store: broken } : {}) });
        const v = newVisits(() => f.browser);
        expect(v.firstSource()).toBe("first");
        f.browser.search = `?utm_source=${later}`;
        for (const p of visited) v.visit(p);
        const opened = visited.filter((p) => p !== "/app").filter((p, i, all) => p !== all[i - 1]);
        expect(f.sent.map((s) => s.page)).toEqual(opened);
        expect(f.sent.every((s) => s.source === "first")).toBe(true);
      }),
    );
  });

  it("keeps the first source for the tab, across a reload", () => {
    const f = fake({ referrer: "https://news.example/a?b" });
    expect(newVisits(() => f.browser).firstSource()).toBe("news.example");
    f.browser.referrer = "https://accounts.google.com/";
    expect(newVisits(() => f.browser).firstSource()).toBe("news.example");
  });

  it("names where a tab came from and what it is on", () => {
    expect(cameFrom("", "", "a.com")).toBe("direct");
    expect(cameFrom("", "https://a.com/x", "a.com")).toBe("direct");
    expect(cameFrom("", "not an address", "a.com")).toBe("direct");
    expect(cameFrom("?utm_source=x", "https://b.com/", "a.com")).toBe("x");
    expect([deviceOf(false, 300), deviceOf(true, 767), deviceOf(true, 768)]).toEqual(["desktop", "phone", "tablet"]);
  });

  it("a failing send does not reach the page", () => {
    const f = fake({ send: () => { throw new Error("offline"); } });
    expect(() => newVisits(() => f.browser).visit("/")).not.toThrow();
  });
});
