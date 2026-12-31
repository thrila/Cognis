import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { drawnPage, scriptsOf, shellPage, sitemap } from "./page.js";
import { draw, DRAWN_PAGES } from "./pages.js";
import { usedCss } from "./used-css.js";

// The last step of the build (npm run build): draws the public pages into dist, so a visitor reads them before any script
// has loaded. The front page is dist/front.html and public/_redirects shows it at "/"; shell.html is what
// every address that is not a file gets (src/platform/pages.ts).

const [dist] = process.argv.slice(2);
if (dist === undefined) throw new Error("say where the built site is");
const at = (p: string): string => join(dist, p);
const Built = z.object({ file: z.string(), imports: z.array(z.string()).optional(), css: z.array(z.string()).optional() });
const manifest = z.record(z.string(), Built).parse(JSON.parse(readFileSync(at(".vite/manifest.json"), "utf8")));
const template = readFileSync(at("index.html"), "utf8");
const entry = manifest["index.html"];
const css = entry?.css?.[0];
if (entry === undefined || css === undefined) throw new Error("the build has no first script or no styles");
const styles = readFileSync(at(css), "utf8");
const font = /\/assets\/onest-latin-wght-[^)"']+\.woff2/.exec(styles)?.[0];
if (font === undefined) throw new Error("the styles have no Onest");

for (const page of DRAWN_PAGES) {
  const body = await draw(page.path);
  const scripts = [...new Set([...scriptsOf(manifest, "index.html"), ...(page.path.startsWith("/app/") ? scriptsOf(manifest, "src/Workspace.tsx") : []), ...scriptsOf(manifest, page.script)])];
  const html = drawnPage(template, { path: page.path, title: page.title, pictured: page.pictured === true, body, style: usedCss(styles, body), font, entry: `/${entry.file}`, scripts, css: `/${css}` });
  const file = at(page.path === "/" ? "front.html" : `${page.path.slice(1)}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

/** A screen another one is built from has a shared script, which the manifest lists by its file's name. */
const screen = (name: string): string[] => scriptsOf(manifest, Object.keys(manifest).find((k) => k === `src/pages/${name}.tsx`) ?? Object.keys(manifest).find((k) => k.startsWith(`_${name}-`)) ?? name);
const shell = shellPage(template, scriptsOf(manifest, "src/Workspace.tsx"), {
    "/app/desk": screen("Desk"),
    "/app/playbooks": screen("Playbooks"),
    "/app/markets": screen("Markets"),
    "/app/scenarios": screen("Scenarios"),
    "/app/connect": screen("Connect"),
    "/app/alerts": screen("Alerts"),
    "/app/venues": screen("Venues"),
    "/app/leaderboard": screen("Leaderboard"),
    "/app/portfolio": screen("Portfolio"),
    "/app/start": screen("Start"),
  });
// The Worker answers with shell.html at every address that is not a file; index.html is "/" if the host ever ignores _redirects.
for (const name of ["shell.html", "index.html"]) writeFileSync(at(name), shell);
writeFileSync(at("sitemap.xml"), sitemap(DRAWN_PAGES.map((p) => p.path)));
rmSync(at(".vite"), { recursive: true });
