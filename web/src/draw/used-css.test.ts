import fc from "fast-check";
import { transform } from "lightningcss";
import { describe, expect, it } from "vitest";
import { namesIn, usedCss } from "./used-css.js";

describe("the styles a page is drawn with", () => {
  const names = ["one", "two", "lg:three", "w-1/2", "[&>*]:p-1"];
  const esc = (n: string): string => n.replace(/[^\w-]/g, (c) => `\\${c}`);
  // Invariant: a rule stays exactly when all the classes of one of its selectors are in the page, at any depth of @media.
  it("keep every rule that could apply, and only those", () => {
    fc.assert(
      fc.property(fc.subarray(names), fc.array(fc.tuple(fc.subarray(names, { minLength: 1 }), fc.boolean()), { minLength: 1, maxLength: 8 }), (have, rules) => {
        const page = `<p class="${have.join(" ").replaceAll("&", "&amp;").replaceAll(">", "&gt;")}">x</p>`;
        const css = rules.map(([need, media], i) => {
          const rule = `${need.map((n) => `.${esc(n)}`).join("")}{--r${String(i)}x:1}`;
          return media ? `@media (min-width:1px){${rule}}` : rule;
        });
        const out = usedCss(css.join("\n"), page).rules;
        rules.forEach(([need], i) => expect(out.includes(`--r${String(i)}x`)).toBe(need.every((n) => have.includes(n))));
      }),
    );
  });
  it("keep states and lists of selectors, the motions they name, and the Latin fonts apart", () => {
    const css = `:root{--a:1}.gone,.here:hover{color:red}.here{animation:turn 1s}:is(.gone,.here) p{top:0}aside{left:0}
      @keyframes turn{to{rotate:1turn}}@keyframes lost{to{rotate:2turn}}
      @font-face{font-family:O;src:url(/assets/onest-latin-wght-normal-1.woff2)}@font-face{font-family:O;src:url(/assets/onest-cyrillic-wght-normal-1.woff2)}`;
    const { rules, fonts } = usedCss(css, '<p class="here">x</p>');
    for (const kept of ["--a:1", ".here:hover", "@keyframes turn", "top:0"]) expect(rules).toContain(kept);
    for (const left of ["lost", "aside", "@font-face"]) expect(rules).not.toContain(left);
    expect(fonts.match(/@font-face/g)).toHaveLength(1);
    expect(fonts).toContain("onest-latin");
    expect(() => transform({ filename: "x.css", code: new TextEncoder().encode(rules + fonts) })).not.toThrow();
  });
  it("look inside :is and :where, and at ids and elements", () => {
    const kept = (selector: string): boolean => usedCss(`${selector}{--here:1}`, '<p class="here" id="top">x</p>').rules.includes("--here");
    for (const yes of ["p", "P", "#top", "body p", ":is(.here,.gone)", ":where(.gone,p)", ".here:not(.gone)", ".here[data-x]", "*"]) expect(kept(yes), yes).toBe(true);
    for (const no of ["b", "#foot", ".here b", ":is(.gone,b) p", ":where(.gone) .here", ".here #foot"]) expect(kept(no), no).toBe(false);
  });
  it("keep a typed property only when a kept rule uses it, and a motion by its whole name", () => {
    const typed = (n: string): string => `@property ${n}{syntax:"*";inherits:false}`;
    const { rules } = usedCss(`.here{width:var(--used);animation:spin-slow 1s}.gone{width:var(--lost)}${typed("--used")}${typed("--lost")}@keyframes spin{to{top:0}}@keyframes spin-slow{to{top:1px}}`, '<p class="here">x</p>');
    expect(rules).toContain("@property --used");
    expect(rules).not.toContain("--lost");
    expect(rules.match(/@keyframes/g)).toHaveLength(1);
  });
  it("read class names the way React writes them", () => {
    expect([...namesIn('<svg class="a  [&amp;&gt;*]:p-1" id="x"></svg>').classes]).toEqual(["a", "[&>*]:p-1"]);
    expect([...namesIn(`<i class="&lt; &quot; &#x27; &amp;lt;"></i>`).classes]).toEqual(["<", '"', "'", "&lt;"]);
  });
});
