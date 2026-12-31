import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { match, wayOf } from "./router.js";

describe("matching an address", () => {
  // Invariant: whatever text is put in an address comes back as it was, and no address can crash the page.
  it("gives back any text that was put in", () => {
    fc.assert(fc.property(fc.string({ unit: "grapheme", minLength: 1 }), (id) => {
      expect(match("/u/:handle", `/u/${encodeURIComponent(id)}`)).toEqual({ handle: id });
    }));
  });
  it("never throws on an address someone typed", () => {
    fc.assert(fc.property(fc.webPath(), fc.string(), (path, typed) => {
      for (const p of [path, `/u/${typed}`]) expect(() => match("/u/:handle", p)).not.toThrow();
    }));
    expect(match("/u/:handle", "/u/%")).toBeNull();
  });
  it("needs every part", () => {
    expect(match("/app/runs/:id", "/app/runs")).toBeNull();
    expect(match("/app/runs/:id", "/app/runs/a/b")).toBeNull();
    expect(match("/app/runs/:id", "/app/other/a")).toBeNull();
  });
});

describe("which way a move goes", () => {
  const part = fc.stringMatching(/^[a-z0-9]{1,8}$/);
  const path = fc.array(part, { minLength: 1, maxLength: 4 }).map((p) => `/${p.join("/")}`);
  // Invariant: going back undoes going in, and only a page below this one is "in".
  it("is the opposite on the way back", () => {
    fc.assert(fc.property(path, path, part, (a, b, more) => {
      const back = { in: "out", out: "in", across: "across" } as const;
      expect(wayOf(b, a)).toBe(back[wayOf(a, b)]);
      expect(wayOf(a, `${a}/${more}`)).toBe("in");
      // A longer name that starts the same is another page, not one inside it.
      expect(wayOf(a, `${a}${more}`)).toBe("across");
    }));
  });
});
