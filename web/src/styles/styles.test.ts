import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BUTTON_KIND, BUTTON_SIZE } from "../components/ui/recipe.js";
import { contrast, CORNERS, LIMITS, lookTokens, PLAIN, TYPE } from "../domain/look.js";
import { SHOCK_COLOR } from "../domain/runs.js";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (p: string): string => readFileSync(`${SRC}/${p}`, "utf8");
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx|css)$/.test(f));
const tokens = read("styles/tokens.css");
const vars = (css: string): Record<string, string> => Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? "", m[2] ?? ""]));
const block = (start: string): Record<string, string> => vars(tokens.slice(tokens.indexOf(start)).split("}")[0] ?? "");
const LIGHT = block(":root {");
const DARK = block(':root:not([data-theme="light"]) {');

/** Every place a pattern is still written straight into a screen. */
const found = (pattern: RegExp, allowed: readonly string[] = []): string[] =>
  files.filter((f) => !allowed.includes(f)).flatMap((f) => [...read(f).matchAll(pattern)].map((m) => `${f}: ${m[0]}`));

describe("one look", () => {
  it("writes no colour, pixel text size or pixel corner into a screen", () => {
    // Google's own mark keeps its colours; #000 is a mask or ink on a shock's chip, #fff a switch's knob.
    expect(found(/#(?!000\b|fff\b)[0-9a-f]{3,8}\b(?![\w-])/gi, ["styles/tokens.css", "components/brand.tsx"])).toEqual([]);
    expect(found(/\btext-\[\d+px\]|\brounded-\[\d+px\]/g)).toEqual([]);
    // 16px keeps an iPhone from zooming into a field.
    expect(found(/font-size: (?!16px)\d+px|border-radius: (?!999px)\d+px/g, ["styles/tokens.css"])).toEqual([]);
  });
  // Those buttons fail at an address GitHub or Google was not told about. Privy's window has Google in it.
  it("sends nobody to GitHub or Google to sign in, only to Privy", () => {
    const code = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));
    expect(code).toContain("pages/SignIn.tsx");
    expect(code.filter((f) => read(f).includes("auth/oauth/"))).toEqual([]);
  });
  // The owner's rule: say paper, simulated or inflated. `fake_volume` is a saved kind and is never shown.
  it("never says fake or made up to a reader, on a screen, to an agent or in the paper", () => {
    const words = /\bfake|\bmade[- ]up\b/i;
    const code = (text: string): string => text.replaceAll("fake_volume", "").split("\n").filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join("\n");
    const files = ["src", "../src", "../plugins", "../design/paper"].flatMap((dir) => {
      const root = fileURLToPath(new URL(`../../${dir}/`, import.meta.url));
      return readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|md|html)$/.test(f) && !/\.test\./.test(f)).map((f) => ({ f: `${dir}/${f}`, text: readFileSync(`${root}${f}`, "utf8") }));
    });
    expect(files.length).toBeGreaterThan(200);
    expect(files.filter(({ text }) => words.test(code(text).replace(/data:[\w/+-]+;base64,[A-Za-z0-9+/=]+/g, ""))).map(({ f }) => f)).toEqual([]);
  });

  it("has the sizes /app/ui changes", () => {
    const all = vars(tokens);
    for (const [n, v] of Object.entries(TYPE)) expect(all[`--fs-${n}`]).toBe(`${String(v)}px`);
    for (const [n, v] of Object.entries(CORNERS)) expect(all[`--r-${n}`]).toBe(`${String(v)}px`);
    for (const c of [...Object.values(BUTTON_KIND), ...Object.values(BUTTON_SIZE)]) expect(read("styles/base.css")).toContain(`.${c} {`);
    for (const [k, v] of Object.entries(SHOCK_COLOR)) expect(all[`--shock-${k}`]).toBe(v.toLowerCase());
  });
  it("has one dark palette, however it is chosen", () => {
    expect(Object.keys(DARK).length).toBeGreaterThan(15);
    expect(block(':root[data-theme="dark"],')).toEqual(DARK);
  });
  it("keeps words readable on every surface, in both themes", () => {
    for (const [theme, t] of [["light", LIGHT], ["dark", { ...LIGHT, ...DARK }]] as const) {
      const at = (a: string, b: string): number => contrast(t[a] ?? "", t[b] ?? "");
      for (const on of ["--bg", "--surface", "--surface-2"]) {
        for (const word of ["--text", "--text-2", "--accent-text", "--gain", "--loss", "--warn"]) expect(at(word, on), `${theme} ${word} on ${on}`).toBeGreaterThanOrEqual(4.5);
        for (const line of ["--control-border", "--accent-line"]) expect(at(line, on), `${theme} ${line} on ${on}`).toBeGreaterThanOrEqual(3);
      }
      for (const fill of ["--accent", "--accent-strong"]) expect(at("--accent-ink", fill), `${theme} ink on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("trying a look", () => {
  const within = ([min, max]: readonly [number, number]): fc.Arbitrary<number> => fc.integer({ min, max });
  // Sizes stay in order and readable, whatever is tried, and the plain look changes nothing.
  it("keeps the scale in order", () => {
    expect(lookTokens(PLAIN)).toEqual([]);
    fc.assert(
      fc.property(within(LIMITS.type), within(LIMITS.corners), within(LIMITS.space), (type, corners, space) => {
        const all = lookTokens({ type, corners, space });
        for (const kind of ["--fs-", "--r-"]) {
          const sizes = all.filter(([n]) => n.startsWith(kind)).map(([, v]) => Number.parseFloat(v));
          expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
          if (kind === "--fs-") for (const s of sizes) expect(s).toBeGreaterThanOrEqual(9.5);
        }
      }),
    );
  });
  it("measures contrast as WCAG does", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    // Seen on /app/ui: a build writes #ffffff as #fff, and the page showed NaN.
    expect(contrast("#767676", "#fff")).toBe(contrast("#767676", "#ffffff"));
    const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, "0")}`);
    fc.assert(fc.property(hex, hex, (a, b) => contrast(a, b) === contrast(b, a) && contrast(a, b) >= 1 && contrast(a, b) <= 21.0001));
  });
});
