import { SITE } from "../platform/site.js";

// How a drawn page and the app's shell are put together from the index.html Vite builds. Pure text: build.ts reads and
// writes the files.

/** A built script as Vite's manifest has it. */
export interface Built {
  readonly file: string;
  readonly imports?: readonly string[] | undefined;
  readonly css?: readonly string[] | undefined;
}
export type Manifest = Readonly<Record<string, Built>>;

/** Every script that must be there before `name` can run, itself included. */
export function scriptsOf(manifest: Manifest, name: string): string[] {
  const seen = new Set<string>();
  const files: string[] = [];
  const add = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    const built = manifest[key];
    if (built === undefined) throw new Error(`${key} was not built`);
    files.push(`/${built.file}`);
    for (const next of built.imports ?? []) add(next);
  };
  add(name);
  return files;
}

/** Text for a <script>: nothing in it can close the tag. */
const js = (value: unknown): string => JSON.stringify(value).replaceAll("<", "\\u003c");
const attr = (value: string): string => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** One replacement, or the build stops: a template that changed must not quietly give a half-made page. */
function put(html: string, what: RegExp, by: string): string {
  if (!what.test(html)) throw new Error(`index.html has no ${what.source}`);
  return html.replace(what, () => by);
}

const ROOT = /<div id="root">[\s\S]*<\/div>(?=\s*<\/body>)/;
const ENTRY = /\s*<script type="module"[^>]*src="[^"]*"[^>]*><\/script>/;
const LINKS = /\s*<link rel="(?:modulepreload|stylesheet)"[^>]*>/g;

/**
 * Until the page has been shown, only its first part is laid out. Someone who came for a place further down (#how)
 * gets the whole page at once, or the place would move under them.
 */
const FIRST = `<style id="first">#main>section~section{content-visibility:auto;contain-intrinsic-size:auto 900px}</style>\n    <script>if(location.hash)document.getElementById("first").remove()</script>`;

/** Scripts and the rest of the styles wait until the page has been shown, or until the person does something. */
const starter = (entry: string, scripts: readonly string[], css: string): string =>
  `(()=>{let on=false;const add=(rel,href)=>new Promise((done)=>{const l=document.createElement("link");l.rel=rel;l.href=href;l.onload=l.onerror=done;document.head.insertBefore(l,document.getElementById("fonts"))});` +
  `const go=()=>{if(on)return;on=true;document.getElementById("first")?.remove();const css=add("stylesheet",${js(css)});for(const s of ${js(scripts)})add("modulepreload",s);css.then(()=>import(${js(entry)}))};` +
  `if(document.readyState==="complete")go();else addEventListener("load",()=>setTimeout(go,0));setTimeout(go,4000);` +
  `for(const e of ["pointerdown","keydown"])addEventListener(e,go,{once:true,passive:true})})()`;

export interface Drawing {
  readonly path: string;
  readonly title: string | null;
  /** Whether the server draws this page its own picture for shared links (src/service/shares.ts). */
  readonly pictured: boolean;
  readonly body: string;
  /** The styles this page uses, and its fonts. */
  readonly style: { readonly rules: string; readonly fonts: string };
  readonly font: string;
  readonly entry: string;
  readonly scripts: readonly string[];
  readonly css: string;
}

export function drawnPage(template: string, d: Drawing): string {
  let html = put(template, ENTRY, "").replace(LINKS, "");
  html = put(html, /<\/head>/, `<link rel="preload" as="font" type="font/woff2" href="${attr(d.font)}" crossorigin>\n    <style>${d.style.rules}</style>\n    <style id="fonts">${d.style.fonts}</style>\n    ${FIRST}\n    <noscript><link rel="stylesheet" href="${attr(d.css)}"></noscript>\n  </head>`);
  html = put(html, /<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${attr(SITE + d.path)}" />`);
  html = put(html, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${attr(SITE + d.path)}" />`);
  if (d.title !== null) html = put(html, /<title>[^<]*<\/title>/, `<title>${attr(d.title)} ${d.path.startsWith("/app/") ? "·" : "—"} Cognis</title>`);
  if (d.pictured && d.title !== null) {
    const picture = attr(`${SITE}/og${d.path}.png`);
    for (const name of ['property="og:title"', 'name="twitter:title"', 'property="og:image:alt"', 'name="twitter:image:alt"']) html = put(html, new RegExp(`<meta ${name}[^>]*>`), `<meta ${name} content="${attr(d.title)} on Cognis" />`);
    for (const name of ['property="og:image"', 'name="twitter:image"']) html = put(html, new RegExp(`<meta ${name}[^>]*>`), `<meta ${name} content="${picture}" />`);
  }
  // React asks for every picture first, ahead of the words. They can wait their turn.
  const body = d.body.replace(/<link rel="preload" as="image"[^>]*>/g, "");
  return put(html, ROOT, `<div id="root" data-drawn="${attr(d.path)}">${body}</div>\n    <script type="module">${starter(d.entry, d.scripts, d.css)}</script>`);
}

/**
 * The page every other address gets. The app's own scripts are fetched along with the first one, and so is the screen
 * the address names, instead of each being found out about by the one before.
 */
export function shellPage(template: string, always: readonly string[], screens: Readonly<Record<string, readonly string[]>>): string {
  const have = new Set([...template.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]));
  const links = always.filter((s) => !have.has(s)).map((s) => `<link rel="modulepreload" crossorigin href="${attr(s)}">`);
  const known = new Set([...have, ...always]);
  const own = Object.fromEntries(Object.entries(screens).map(([path, scripts]) => [path, scripts.filter((s) => !known.has(s))]));
  const pick = `for(const s of (${js(own)})[location.pathname]??[]){const l=document.createElement("link");l.rel="modulepreload";l.href=s;document.head.append(l)}`;
  return put(template, /<\/head>/, `${links.map((l) => `  ${l}\n`).join("  ")}    <script>${pick}</script>\n  </head>`);
}

/** For search engines: every public page, by its main address. The app itself is not listed; robots.txt keeps it out. */
export function sitemap(paths: readonly string[]): string {
  const urls = paths.filter((p) => !p.startsWith("/app")).map((p) => `  <url><loc>${attr(SITE + p)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
