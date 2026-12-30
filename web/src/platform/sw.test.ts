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
function world() {
  // files: what a script asked for just after its page gets: itself, nothing (the connection went),
  // or the front page (a new build went out in between).
  const w: { build: number; online: boolean; files: "here" | "lost" | "gone" } = { build: 0, online: true, files: "here" };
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
  const self = {
    location: { origin: SITE },
    addEventListener: (k: string, f: Handler) => void on.set(k, f),
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve(), matchAll: () => Promise.resolve([]), openWindow: (u: string) => Promise.resolve(void opened.push(u)) },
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
    await Promise.all(waits);
    return got;
  };
  const get = (path: string, mode = "cors", method = "GET", origin = SITE) => fire("fetch", { request: { url: `${origin}${path}`, method, mode } });
  return { w, asked, stores, shown, opened, fire, get, visit: (path = "/app/desk") => get(path, "navigate") };
}

describe("the service worker", () => {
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
