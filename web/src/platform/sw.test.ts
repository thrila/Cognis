import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";

// The service worker as it is served (web/public/sw.js), against a server that deploys and a
// connection that drops.

const at = (f: string): string => readFileSync(new URL(`../../public/${f}`, import.meta.url), "utf8");
const SITE = "https://cognis.test";
type Handler = (e: object) => void;

/** The live host sends /offline.html on to /offline, and a kept answer remembers that it was sent on. */
const sentOn = (r: Response, was: boolean): Response => (was ? Object.defineProperty(r, "redirected", { value: true }) : r);

class Kept {
  readonly items = new Map<string, Response>();
  constructor(private readonly get: (path: string) => Promise<Response>) {}
  static key = (r: string | Request): string => new URL(typeof r === "string" ? r : r.url, SITE).pathname;
  match = (r: string | Request) => {
    const hit = this.items.get(Kept.key(r));
    return Promise.resolve(hit === undefined ? undefined : sentOn(hit.clone(), hit.redirected));
  };
  put = async (r: string | Request, res: Response) => void this.items.set(Kept.key(r), sentOn(new Response(await res.arrayBuffer(), { headers: res.headers }), res.redirected));
  keys = () => Promise.resolve([...this.items.keys()].map((k) => new Request(`${SITE}${k}`)));
  delete = (r: string | Request) => Promise.resolve(this.items.delete(Kept.key(r)));
  addAll = async (all: string[]) => {
    for (const p of all) await this.put(p, await this.get(p));
  };
}

/** Build n: a page that names its two files, each saying which build it is from. */
const html = (n: number): string => `<html><script src="/assets/app-${String(n)}.js"></script><link href="/assets/app-${String(n)}.css"></html>`;
/** A public page of build n, drawn when the site was built. */
const drawn = (path: string, n: number): string => `<html><style>x{src:url(/assets/app-${String(n)}.css)}</style><div id="root" data-drawn="${path}"></div><script type="module">import("/assets/app-${String(n)}.js")</script></html>`;
const PUBLIC = ["/", "/docs"];
function world() {
  // files: what a script asked for just after its page gets: itself, nothing (the connection went),
  // or the front page (a new build went out in between).
  const w: { build: number; online: boolean; files: "here" | "lost" | "gone"; swapped?: string } = { build: 0, online: true, files: "here" };
  const asked: string[] = [];
  const page = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
  const server = (input: string | Request): Promise<Response> => {
    const path = Kept.key(input);
    asked.push(path);
    if (!w.online) return Promise.reject(new TypeError("offline"));
    const file = /^\/assets\/app-(\d+)\.(js|css)$/.exec(path);
    if (file !== null && w.files === "gone") return Promise.resolve(page(html(w.build + 1)));
    if (file !== null && w.files === "lost") return Promise.reject(new TypeError("dropped"));
    if (file !== null && Number(file[1]) === w.build) return Promise.resolve(new Response(`build ${String(w.build)}`, { headers: { "content-type": "text/javascript" } }));
    if (path === "/offline.html") return Promise.resolve(sentOn(page("offline"), true));
    if (path.startsWith("/brand/")) return Promise.resolve(new Response("png"));
    if (PUBLIC.includes(path) && w.swapped !== undefined) return Promise.resolve(page(w.swapped));
    if (PUBLIC.includes(path)) return Promise.resolve(page(drawn(path, w.build)));
    return Promise.resolve(page(html(w.build))); // The front page, for anything there is not.
  };
  const stores = new Map<string, Kept>();
  const open = (name: string): Promise<Kept> => {
    const s = stores.get(name) ?? new Kept(server);
    stores.set(name, s);
    return Promise.resolve(s);
  };
  const on = new Map<string, Handler>();
  const shown: unknown[][] = [];
  const opened: string[] = [];
  const heard: unknown[] = [];
  const pages: { postMessage: (m: unknown) => void }[] = [];
  const self = {
    location: { origin: SITE },
    addEventListener: (k: string, f: Handler) => void on.set(k, f),
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve(), matchAll: () => Promise.resolve(pages), openWindow: (u: string) => Promise.resolve(void opened.push(u)) },
    registration: { showNotification: (...a: unknown[]) => Promise.resolve(void shown.push(a)) },
  };
  const caches = {
    open,
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (n: string) => Promise.resolve(stores.delete(n)),
    match: async (r: string) => {
      for (const s of stores.values()) {
        const hit = await s.match(r);
        if (hit !== undefined) return hit;
      }
      return undefined;
    },
  };
  runInNewContext(at("sw.js"), { self, caches, fetch: server, URL, Response, Set, Promise, Date });
  const fire = async (kind: string, extra: object): Promise<Response | null> => {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | null = null;
    on.get(kind)?.({ ...extra, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (answer = p) });
    const got = await (answer ?? Promise.resolve(null));
    // Work that is waited for may ask for more to be.
    for (let i = 0; i < waits.length; i += 1) await waits[i];
    return got;
  };
  const get = (path: string, mode = "cors", method = "GET", origin = SITE) => fire("fetch", { request: { url: `${origin}${path}`, method, mode } });
  return { w, asked, stores, shown, opened, heard, pages, fire, get, visit: (path = "/app/desk") => get(path, "navigate") };
}

describe("the service worker", () => {
  it("shows a push and tells the open pages, and shows it even when a page cannot be told", async () => {
    const s = world();
    s.pages.push({ postMessage: (m) => void s.heard.push(m) });
    await s.fire("push", { data: { json: () => ({ id: "n1", title: "SOL broke out" }) } });
    expect(s.shown).toHaveLength(1);
    expect(s.heard).toEqual(["inbox"]);
    s.pages.unshift({ postMessage: () => { throw new Error("gone"); } });
    await s.fire("push", { data: { json: () => ({ id: "n2", title: "SOL fell" }) } });
    expect(s.shown).toHaveLength(2);
  });
  // MN-PWA-1: whatever the path, method or mode, the server's own answers are not its business.
  it("never answers or keeps anything of the API, another site, or a change", async () => {
    const s = world();
    await s.fire("install", {});
    const rest = fc.array(fc.constantFrom("v1", "inbox", "x.js", "assets", ".."), { maxLength: 4 }).map((p) => p.join("/"));
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("api", "mcp", "admin"), rest, fc.constantFrom("navigate", "cors"), fc.constantFrom("GET", "POST"), async (root, tail, mode, method) => {
        const url = new URL(`/${root}/${tail.replaceAll("..", "a")}`, SITE).pathname;
        expect(await s.get(url, mode, method)).toBeNull();
        expect(await s.get(`/${root}`, mode, method)).toBeNull();
      }),
    );
    expect(await s.get("/assets/app-0.js", "cors", "POST")).toBeNull();
    expect(await s.get("/assets/app-0.js", "cors", "GET", "https://elsewhere.test")).toBeNull();
    // A page of ours whose name only begins the same way is a page.
    expect(await s.get("/apis", "navigate")).not.toBeNull();
    for (const c of s.stores.values()) for (const k of c.items.keys()) expect(k).not.toMatch(/^\/(api|mcp|admin)(\/|$)/);
  });

  // MN-PWA-2: after any mix of visits, new builds and lost connections, a page opened offline has
  // every file it asks for, each from its own build; with none to give, it is the offline page.
  // The reference: the page opened offline is the newest one whose files all arrived.
  it("never opens a page with another build's scripts", async () => {
    const step = fc.oneof({ weight: 4, arbitrary: fc.constant("visit" as const) }, { weight: 5, arbitrary: fc.constantFrom("deploy" as const, "drop" as const, "join" as const, "here" as const, "lost" as const, "gone" as const) }, { weight: 1, arbitrary: fc.nat(3).map((n) => ({ file: n })) });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 6, maxLength: 25, size: "max" }), async (steps) => {
        const s = world();
        await s.fire("install", {});
        await s.fire("activate", {});
        let whole: number | null = null;
        const check = async (): Promise<void> => {
          const r = await s.visit();
          // A browser refuses a page that was sent on when it opens one from store.
          expect(r?.redirected).toBe(false);
          const body = await r?.text();
          if (s.w.online) {
            if (s.w.files === "here" || whole === s.w.build) whole = s.w.build;
            return expect(body).toBe(html(s.w.build));
          }
          expect(body).toBe(whole === null ? "offline" : html(whole));
          if (whole === null) return;
          const n = /app-(\d+)\.js/.exec(body ?? "")?.[1] ?? "none";
          for (const ext of ["js", "css"]) expect(await (await s.get(`/assets/app-${n}.${ext}`))?.text()).toBe(`build ${n}`);
        };
        for (const x of steps) {
          if (x === "deploy") s.w.build += 1;
          else if (x === "drop") s.w.online = false;
          else if (x === "join") s.w.online = true;
          else if (x === "here" || x === "lost" || x === "gone") s.w.files = x;
          else if (x === "visit") await check();
          else await s.get(`/assets/app-${String(x.file)}.js`).catch(() => null);
        }
        s.w.online = false;
        await check();
        // The front page is never kept under a script's name.
        for (const [k, v] of s.stores.get("cognis-files-1")?.items ?? []) expect(await v.clone().text(), k).toMatch(/^build /);
      }),
    );
  });
  // MN-PWA-2 for the public pages. The reference: what is shown is the last page of that address whose files all arrived, and
  // the network's when there is none; seeing a page once with a connection is enough for the next visit to have that build.
  it("opens a public page from what is kept, whole, and has the newest for the visit after", async () => {
    const step = fc.oneof({ weight: 5, arbitrary: fc.constantFrom(...PUBLIC) }, { weight: 4, arbitrary: fc.constantFrom("deploy" as const, "drop" as const, "join" as const, "here" as const, "lost" as const, "gone" as const, "app" as const) });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 6, maxLength: 25, size: "max" }), async (steps) => {
        const s = world();
        await s.fire("install", {});
        await s.fire("activate", {});
        const last = new Map<string, number>();
        // A build's two files, once some visit has brought them, stay for as long as a kept page names them.
        const held = new Set<number>();
        for (const x of steps) {
          if (x === "deploy") s.w.build += 1;
          else if (x === "drop") s.w.online = false;
          else if (x === "join") s.w.online = true;
          else if (x === "here" || x === "lost" || x === "gone") s.w.files = x;
          else {
            const at = x === "app" ? "/app/desk" : x;
            const body = await (await s.visit(at))?.text();
            const show = (n: number): string => (x === "app" ? html(n) : drawn(at, n));
            const before = last.get(at);
            if (x !== "app" && before !== undefined) expect(body).toBe(show(before));
            else if (s.w.online) expect(body).toBe(show(s.w.build));
            else expect(body).toBe(before !== undefined ? show(before) : last.has("/app/desk") ? html(last.get("/app/desk") ?? -1) : "offline");
            if (s.w.online && (s.w.files === "here" || held.has(s.w.build))) last.set(at, s.w.build);
            held.clear();
            for (const n of last.values()) held.add(n);
            // Whatever is kept can be opened: both its files are there, from its own build.
            const { online } = s.w;
            s.w.online = false;
            for (const n of held) for (const ext of ["js", "css"]) expect(await (await s.get(`/assets/app-${String(n)}.${ext}`))?.text()).toBe(`build ${String(n)}`);
            s.w.online = online;
          }
        }
      }),
    );
  });
  it("keeps the page that was open before the worker was, and nothing it is not asked to", async () => {
    const s = world();
    await s.fire("install", {});
    await s.fire("message", { data: { keep: "/docs" } });
    for (const keep of ["/app/desk", "/api/v1/runs", "https://elsewhere.test/", null, 7]) await s.fire("message", { data: { keep } });
    await s.fire("message", { data: null });
    expect([...(s.stores.get("cognis-pages-1")?.items.keys() ?? [])].filter((k) => !k.startsWith("/brand/"))).toEqual(["/offline.html", "/docs"]);
    s.w.online = false;
    expect(await (await s.visit("/docs"))?.text()).toBe(drawn("/docs", 0));
  });
  it("never keeps the app's shell or another page under a public page's address", async () => {
    for (const other of [html(0), drawn("/", 0)]) {
      const s = world();
      await s.fire("install", {});
      s.w.swapped = other;
      expect(await (await s.visit("/docs"))?.text()).toBe(other);
      s.w.online = false;
      expect(await (await s.visit("/docs"))?.text()).toBe("offline");
    }
  });
  it("knows the pages that are drawn, and leaves the app's to the network", () => {
    const list = /const DRAWN = (\[[^\]]*\])/.exec(at("sw.js"))?.[1] ?? "[]";
    expect(JSON.parse(list)).toEqual([...readFileSync(new URL("../draw/pages.tsx", import.meta.url), "utf8").matchAll(/\{ path: "([^"]+)"/g)].map((m) => m[1]).filter((p) => p?.startsWith("/app") !== true));
  });
  it("shows the offline page when a kept page has lost one of its files", async () => {
    const s = world();
    await s.fire("install", {});
    await s.visit();
    s.stores.get("cognis-files-1")?.items.delete("/assets/app-0.css");
    s.w.online = false;
    expect(await (await s.visit())?.text()).toBe("offline");
  });
  it("opens the last page there was, without a connection", async () => {
    const s = world();
    await s.fire("install", {});
    s.w.online = false;
    expect(await (await s.visit())?.text()).toBe("offline");
    s.w.online = true;
    await s.visit();
    s.w.online = false;
    expect(await (await s.visit("/app/alerts"))?.text()).toBe(html(0));
  });

  it("shows what was pushed, once for each, and opens the inbox", async () => {
    const s = world();
    const push = (json: () => unknown) => s.fire("push", { data: { json } });
    await push(() => ({ id: "ntf_a", title: "SOL breakout", body: "1h bar closed at 150", severity: "urgent", label: null, at: 5 }));
    expect(s.shown[0]).toMatchObject(["SOL breakout", { body: "1h bar closed at 150", tag: "ntf_a", timestamp: 5, requireInteraction: true }]);
    // Anything else still shows something: a browser takes push away from a site that stays silent.
    await push(() => {
      throw new Error("not JSON");
    });
    await fc.assert(fc.asyncProperty(fc.jsonValue(), (v) => push(() => v).then(() => true)));
    expect(s.shown).toHaveLength(102);
    for (const [title] of s.shown) expect(title).toMatch(/./s);
    await s.fire("notificationclick", { notification: { close: () => undefined } });
    expect(s.opened).toEqual(["/app/alerts"]);
  });
});

describe("the app's manifest", () => {
  const Manifest = z.object({ start_url: z.string(), scope: z.literal("/"), display: z.literal("standalone"), background_color: z.string(), icons: z.array(z.object({ src: z.string(), sizes: z.string(), purpose: z.string() })), shortcuts: z.array(z.object({ name: z.string(), url: z.string() })) });
  it("has icons of the size it says, and places that exist", () => {
    const m = Manifest.parse(JSON.parse(at("manifest.webmanifest")));
    for (const i of m.icons) {
      const png = readFileSync(new URL(`../../public${i.src}`, import.meta.url));
      expect(`${String(png.readUInt32BE(16))}x${String(png.readUInt32BE(20))}`, i.src).toBe(i.sizes);
    }
    expect(new Set(m.icons.map((i) => `${i.sizes} ${i.purpose}`)).size).toBe(4);
    const routes = readFileSync(new URL("../Workspace.tsx", import.meta.url), "utf8");
    expect(m.shortcuts.map((x) => x.name)).toEqual(["Home", "Alerts", "New strategy"]);
    for (const u of [m.start_url, ...m.shortcuts.map((x) => x.url)]) expect(routes).toContain(`"${u}"`);
    // The page, its first paint and the installed window are one colour.
    const tokens = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8");
    expect(tokens).toContain(`--bg: ${m.background_color};`);
    expect(readFileSync(new URL("../../index.html", import.meta.url), "utf8")).toContain(`name="theme-color" content="${m.background_color}"`);
  });
});
