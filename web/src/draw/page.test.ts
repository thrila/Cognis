import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { drawnPage, scriptsOf, shellPage, sitemap, type Drawing, type Manifest } from "./page.js";

const TEMPLATE = `<!doctype html>
<html><head>
    <link rel="canonical" href="https://cognislabs.xyz/" />
    <meta property="og:url" content="https://cognislabs.xyz/" />
${['property="og:title"', 'property="og:image"', 'property="og:image:alt"', 'name="twitter:title"', 'name="twitter:image"', 'name="twitter:image:alt"'].map((n) => `    <meta ${n} content="general" />`).join("\n")}
    <title>Cognis: home</title>
    <script type="module" crossorigin src="/assets/index-1.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/shared-1.js">
    <link rel="stylesheet" crossorigin href="/assets/index-1.css">
  </head>
  <body>
    <div id="root"><div class="boot"><b></b></div></div>
  </body>
</html>`;
const DRAWING: Drawing = { path: "/docs", title: "Docs", pictured: true, body: "<h1>Docs</h1>", style: { rules: "h1{color:red}", fonts: "@font-face{font-family:x}" }, font: "/assets/onest.woff2", entry: "/assets/index-1.js", scripts: ["/assets/index-1.js", "/assets/shared-1.js"], css: "/assets/index-1.css" };

/** Runs a page's own script against a made-up document, and says what it asked for, in order. */
function opened(code: string, at: { path?: string; ready?: string } = {}): { asked: string[]; fire: (event: string) => void; tick: () => Promise<void>; left: { ms: number; f: () => void }[]; first: { gone: number } } {
  const asked: string[] = [];
  const on = new Map<string, () => void>();
  const left: { ms: number; f: () => void }[] = [];
  const first = { gone: 0, remove: () => void (first.gone += 1) };
  const fonts = { id: "fonts" };
  const add = (l: { rel: string; href: string; onload?: () => void }): void => {
    asked.push(`${l.rel} ${l.href}`);
    queueMicrotask(() => l.onload?.());
  };
  runInNewContext(code.replaceAll("import(", "load("), {
    location: { pathname: at.path ?? "/docs" },
    load: (s: string) => asked.push(`run ${s}`),
    setTimeout: (f: () => void, ms: number) => left.push({ ms, f }),
    addEventListener: (name: string, f: () => void) => on.set(name, f),
    document: {
      readyState: at.ready ?? "loading",
      createElement: () => ({}),
      getElementById: (id: string) => (id === "first" ? first : id === "fonts" ? fonts : null),
      head: { append: add, insertBefore: (l: { rel: string; href: string }, before: unknown) => (before === fonts ? add(l) : asked.push("in the wrong place")) },
    },
  });
  return { asked, left, first, fire: (e) => on.get(e)?.(), tick: () => new Promise((r) => void setImmediate(r)) };
}
const lastScript = (html: string): string => [...html.matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
const EVERYTHING = ["stylesheet /assets/index-1.css", "modulepreload /assets/index-1.js", "modulepreload /assets/shared-1.js", "run /assets/index-1.js"];

describe("a drawn page", () => {
  it("say which page they are, and start no script before they are shown", () => {
    const html = drawnPage(TEMPLATE, DRAWING);
    expect(html).toContain('<div id="root" data-drawn="/docs"><h1>Docs</h1></div>');
    expect(html).toContain("<title>Docs — Cognis</title>");
    expect(html).toContain('<link rel="canonical" href="https://cognislabs.xyz/docs" />');
    // Its own picture for shared links, or the general one.
    expect(html.match(/content="https:\/\/cognislabs\.xyz\/og\/docs\.png"/g)).toHaveLength(2);
    expect(html.match(/content="Docs on Cognis"/g)).toHaveLength(4);
    expect(drawnPage(TEMPLATE, { ...DRAWING, pictured: false }).match(/content="general"/g)).toHaveLength(6);
    // Nothing in the page asks for a script or the whole stylesheet by itself.
    expect(html).not.toMatch(/<script[^>]*src=|rel="modulepreload"/);
    expect(html.replace(/<noscript>.*<\/noscript>/, "")).not.toContain('<link rel="stylesheet"');
    // The whole stylesheet goes in ahead of the fonts, or they would be fetched twice.
    expect(html.indexOf("h1{color:red}")).toBeLessThan(html.indexOf('<style id="fonts">'));
  });
  it("start their scripts once shown: the styles first, then the app, once", async () => {
    const page = opened(lastScript(drawnPage(TEMPLATE, DRAWING)));
    expect(page.asked).toEqual([]);
    page.fire("load");
    // After the load event, not in it; and in any case after four seconds, if a picture never comes.
    expect(page.asked).toEqual([]);
    expect(page.left.map((x) => x.ms)).toEqual([4000, 0]);
    page.left[1]?.f();
    expect(page.asked).toEqual(EVERYTHING.slice(0, 3));
    await page.tick();
    expect(page.asked).toEqual(EVERYTHING);
    expect(page.first.gone).toBe(1);
    page.left[0]?.f();
    page.fire("keydown");
    await page.tick();
    expect(page.asked).toEqual(EVERYTHING);
  });
  it("start at once when someone does something, or when the page has already loaded", async () => {
    for (const event of ["pointerdown", "keydown"]) {
      const page = opened(lastScript(drawnPage(TEMPLATE, DRAWING)));
      page.fire(event);
      await page.tick();
      expect(page.asked, event).toEqual(EVERYTHING);
    }
    const late = opened(lastScript(drawnPage(TEMPLATE, DRAWING)), { ready: "complete" });
    await late.tick();
    expect(late.asked).toEqual(EVERYTHING);
  });
  it("leave pictures for later, keep the front page's own title, and cannot be broken out of", () => {
    const html = drawnPage(TEMPLATE, { ...DRAWING, title: null, body: '<link rel="preload" as="image" href="/a.webp"/><p>x</p>', entry: "/assets/</script>.js" });
    expect(html).toContain('data-drawn="/docs"><p>x</p></div>');
    expect(html).toContain("<title>Cognis: home</title>");
    expect(html).not.toContain("</script>.js");
    expect(html).toContain('<meta property="og:url" content="https://cognislabs.xyz/docs" />');
    expect(html).toContain('<link rel="preload" as="font" type="font/woff2" href="/assets/onest.woff2" crossorigin>');
    expect(html).toContain('<noscript><link rel="stylesheet" href="/assets/index-1.css"></noscript>');
    expect(html).toContain("#main>section~section{content-visibility:auto");
    expect(drawnPage(TEMPLATE, { ...DRAWING, title: 'A & "B" <C>' })).toContain("<title>A &amp; &quot;B&quot; &lt;C> — Cognis</title>");
  });
  it("stop the build when index.html is not as expected", () => {
    for (const gone of [/<title>.*<\/title>/, /<link rel="canonical"[^>]*>/, /<script type="module".*<\/script>/, /<div id="root">.*<\/div><\/div>/]) {
      expect(TEMPLATE).toMatch(gone);
      expect(() => drawnPage(TEMPLATE.replace(gone, ""), DRAWING)).toThrow("index.html has no");
    }
  });
});

describe("the app's shell", () => {
  it("asks for the opened screen's scripts, and never for one twice", () => {
    const html = shellPage(TEMPLATE, ["/assets/index-1.js", "/assets/app.js"], { "/app/desk": ["/assets/app.js", "/assets/desk.js"] });
    expect(html.match(/\/assets\/app\.js/g)).toHaveLength(1);
    expect(html).toContain('{"/app/desk":["/assets/desk.js"]}');
    expect(html).toContain('<div id="root"><div class="boot">');
    expect(html).toContain('<link rel="modulepreload" crossorigin href="/assets/app.js">');
    expect(opened(lastScript(html), { path: "/app/desk" }).asked).toEqual(["modulepreload /assets/desk.js"]);
    expect(opened(lastScript(html), { path: "/app/other" }).asked).toEqual([]);
  });
  // Invariant: every script a script needs is listed, each once, whatever the imports look like (loops too).
  it("finds everything a script needs, once", () => {
    const names = ["a", "b", "c", "d", "e"];
    fc.assert(
      fc.property(fc.array(fc.subarray(names), { minLength: 5, maxLength: 5 }), (graph) => {
        const m: Manifest = Object.fromEntries(names.map((n, i) => [n, { file: `${n}.js`, imports: graph[i] ?? [] }]));
        const reach = new Set(["a"]);
        for (let i = 0; i < names.length; i += 1) for (const n of [...reach]) for (const k of m[n]?.imports ?? []) reach.add(k);
        const got = scriptsOf(m, "a");
        expect(got).toHaveLength(reach.size);
        expect(new Set(got)).toEqual(new Set([...reach].map((n) => `/${n}.js`)));
      }),
    );
    expect(() => scriptsOf({ a: { file: "a.js", imports: ["gone"] } }, "a")).toThrow("gone was not built");
  });
  // Invariant: a public page is listed once at the main address, an app page never, and the file is well formed.
  it("lists every public page for search engines, and nothing of the app", () => {
    const path = fc.tuple(fc.boolean(), fc.stringMatching(/^[a-z&<-]{1,12}$/)).map(([app, name]) => `${app ? "/app/" : "/p-"}${name}`);
    fc.assert(
      fc.property(fc.uniqueArray(path), (paths) => {
        const found = [...sitemap(paths).matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => (m[1] ?? "").replaceAll("&lt;", "<").replaceAll("&amp;", "&"));
        expect(found).toEqual(paths.filter((p) => p.startsWith("/p-")).map((p) => `https://cognislabs.xyz${p}`));
      }),
    );
  });
});
