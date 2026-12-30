import { transform, type SelectorComponent } from "lightningcss";

// The styles one drawn page needs before its scripts come. Everything is kept that could apply to what is in the page:
// a rule is left out only when it names a class, an id or an element the page does not have. The whole
// stylesheet still comes afterwards, so a rule left out by mistake is late, never lost.

export interface Names {
  readonly classes: ReadonlySet<string>;
  readonly ids: ReadonlySet<string>;
  readonly tags: ReadonlySet<string>;
}

/** The names in a page React has written: it always quotes attributes with ". */
export function namesIn(html: string): Names {
  const plain = (v: string): string => v.replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
  const all = (re: RegExp): string[] => [...html.matchAll(re)].map((m) => plain(m[1] ?? ""));
  return {
    classes: new Set(all(/\sclass="([^"]*)"/g).flatMap((c) => c.split(/\s+/).filter((x) => x !== ""))),
    ids: new Set(all(/\sid="([^"]*)"/g)),
    tags: new Set(["html", "head", "body", ...all(/<([a-zA-Z][\w-]*)/g).map((t) => t.toLowerCase())]),
  };
}

/** Whether a selector could match in the page. What it cannot tell (attributes, states, :not) counts as a match. */
export function couldMatch(selector: readonly SelectorComponent[], names: Names): boolean {
  return selector.every((c) => {
    if (c.type === "class") return names.classes.has(c.name);
    if (c.type === "id") return names.ids.has(c.name);
    if (c.type === "type") return names.tags.has(c.name.toLowerCase());
    if (c.type === "pseudo-class" && (c.kind === "is" || c.kind === "where")) return c.selectors.some((s) => couldMatch(s, names));
    return true;
  });
}

export interface Used {
  readonly rules: string;
  /** Onest's Latin letters. The rest come with the whole stylesheet, once the page has been shown. Kept apart, so the page can hold them after the whole stylesheet: a font declared again later is fetched again. */
  readonly fonts: string;
}

export function usedCss(css: string, html: string): Used {
  const names = namesIn(html);
  const pass = (code: string, visitor: NonNullable<Parameters<typeof transform>[0]["visitor"]>): string => new TextDecoder().decode(transform({ filename: "used.css", code: new TextEncoder().encode(code), minify: true, visitor }).code);
  const rules = pass(css, { Rule: { style: (r) => (r.value.selectors.some((s) => couldMatch(s, names)) ? undefined : []) } });
  const fonts = pass(css, { Rule: (r) => (r.type === "font-face" && JSON.stringify(r.value).includes("onest-latin-wght-") ? undefined : []) });
  // Then what only those rules could have asked for: motions and typed properties.
  const without = (at: string): string => rules.replace(new RegExp(`@${at}[^{]*\\{(?:[^{}]|\\{[^{}]*\\})*\\}`, "g"), "");
  const said = without("keyframes");
  const typed = without("property");
  const kept = pass(rules, {
    Rule: {
      keyframes: (r) => (new RegExp(`(?<![\\w-])${r.value.name.value}(?![\\w-])`).test(said) ? undefined : []),
      property: (r) => (typed.includes(r.value.name) ? undefined : []),
      "font-face": () => [],
    },
  });
  return { rules: kept, fonts };
}
