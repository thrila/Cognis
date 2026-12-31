import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fitted, measure, plain, shareSvg, wrapped } from "./share-card.js";

const text = fc.oneof(fc.string(), fc.string({ unit: "binary" }));

describe("the drawing of a share picture", () => {
  // Words never run past the room they have.
  it("cuts and wraps to the room there is", () => {
    fc.assert(fc.property(text, fc.integer({ min: 200, max: 1100 }), fc.integer({ min: 1, max: 4 }), (t, room, most) => {
      expect(measure(fitted(t, 40, room), 40)).toBeLessThanOrEqual(room);
      const lines = wrapped(t, 40, room, most);
      expect(lines.length).toBeLessThanOrEqual(most);
      for (const l of lines) expect(measure(l, 40)).toBeLessThanOrEqual(room);
    }));
    expect(wrapped("Break it before the market does", 88, 640, 3)).toEqual(["Break it before", "the market", "does"]);
    expect(wrapped("Break it before the market does", 88, 640, 2)).toEqual(["Break it before", "the market d…"]);
    expect(wrapped("one two", 10, 500, 2)).toEqual(["one two"]);
  });
  // MN-SH-3: nothing a person wrote becomes markup.
  it("keeps what people wrote as words", () => {
    fc.assert(fc.property(text, (t) => {
      const out = plain(t);
      expect(out).not.toMatch(/[<>"]|&(?!(amp|lt|gt|quot);)/);
      expect(Array.from(out).every((c) => c >= " " && c !== "\ufffe" && c !== "\uffff")).toBe(true);
    }));
    expect(plain(`a<b>&"c"\u0000`)).toBe("a&lt;b&gt;&amp;&quot;c&quot;");
    const svg = shareSvg({ over: "<script>", title: "</text><image href='x'/>", figure: null, note: "<b>", line: [], rows: [], picture: null }, "L");
    expect(svg.match(/<image /g)).toHaveLength(1);
    expect(svg).not.toContain("<script");
  });
  it("draws the line inside the picture, flat or not, and only from numbers", () => {
    fc.assert(fc.property(fc.array(fc.oneof(fc.double({ min: -1e12, max: 1e12, noNaN: true }), fc.constant(Number.NaN), fc.constant(Number.POSITIVE_INFINITY)), { maxLength: 60 }), (line) => {
      const svg = shareSvg({ over: "", title: "x", figure: { text: "1", change: null, down: false }, note: "", line, rows: [], picture: null }, "L");
      expect(svg).not.toMatch(/NaN|Infinity|undefined/);
      const drawn = /<path d="M ([^"]+)" fill="none" stroke="#b4ff39" stroke-width="5"/.exec(svg)?.[1];
      expect(drawn !== undefined).toBe(line.filter(Number.isFinite).length > 1);
      for (const p of drawn?.split(" L ") ?? []) {
        const [x, y] = p.split(" ").map(Number);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1200);
        expect(y).toBeGreaterThanOrEqual(410);
        expect(y).toBeLessThanOrEqual(566);
      }
    }));
  });
  // The whole drawing, looked at once as a picture on 2026-12-31: a change to it must be meant.
  it("is drawn as it was when it was looked at", () => {
    const base = { over: "Docs", title: "How Cognis works", figure: null, note: "Set up your agent, write a strategy, test it, run it on paper.", line: [], rows: [], picture: null };
    const figure = { text: "$50,752.00", change: "↑ 1.23% today", down: false };
    const rows = ["Dip", "Break", "Fade", "Fourth"].map((left, i) => ({ left, right: `Score ${String(i)}` }));
    const cards = {
      page: base,
      long: { ...base, title: "Break it before the market does" },
      person: { ...base, picture: "FACE" },
      up: { ...base, figure, line: [1, 3, 2] },
      flat: { ...base, figure: { ...figure, change: null }, line: [2, 2] },
      down: { ...base, figure: { ...figure, down: true }, line: [3, 1], picture: "FACE" },
      crowded: { ...base, figure: { ...figure, text: "$123,456,789,012.00" }, line: [1] },
      rows: { ...base, rows },
    };
    for (const [name, card] of Object.entries(cards)) expect(shareSvg(card, "LOGO").replaceAll("><", ">\n<"), name).toMatchSnapshot(name);
  });
  it("cuts at the exact edge", () => {
    const room = measure("abc def", 40);
    expect([fitted("abc def", 40, room), fitted("abc def", 40, room - 0.01)]).toEqual(["abc def", "abc d…"]);
    expect(wrapped("abc def", 40, room, 2)).toEqual(["abc def"]);
    expect(wrapped("  abc   def ", 40, room - 0.01, 2)).toEqual(["abc", "def"]);
    expect(fitted("abc", 40, 0)).toBe("…");
    expect([measure("−…↑↓", 100), measure("愛", 100), measure(" ~", 100)]).toEqual([302, 120, measure("~ ", 100)]);
  });
});
