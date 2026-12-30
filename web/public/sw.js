// Cognis's service worker (SPEC.md "Phone and desktop app (PWA) and push").
// It does two things: show the notifications sent to this device, and open the app without a
// connection. It never touches /api, /mcp or /admin (MN-PWA-1).
//
// MN-PWA-2, a page and its scripts from one build: a page always comes from the network when there
// is one. The copy kept for later names its scripts, whose names are made from what is in them, so
// a kept page can only ever be opened with its own. It is opened only when all of them are kept too.

const PAGES = "cognis-pages-1";
const FILES = "cognis-files-1";
const SHELL = "/__shell";
const OFFLINE = "/offline.html";
const KEPT = [OFFLINE, "/brand/cognis-mark-light.png", "/brand/cognis-mark-dark.png", "/brand/icon-192.png"];
const NEVER = /^\/(api|mcp|admin)(\/|$)/;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(PAGES).then((c) => c.addAll(KEPT)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith("cognis-") && n !== PAGES && n !== FILES).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const isPage = (r) => r.ok && (r.headers.get("content-type") ?? "").includes("text/html");
/** The scripts and styles a page asks for. */
const partsOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)].map((m) => m[1]))];

/** Keep a page for later, once all its files are here: until then the page before it stays, whole. */
async function keep(html) {
  const pages = await caches.open(PAGES);
  const was = await pages.match(SHELL);
  if (was !== undefined && (await was.text()) === html) return;
  const files = await caches.open(FILES);
  const parts = partsOf(html);
  await Promise.all(parts.map((p) => fileOf(p)));
  if ((await Promise.all(parts.map((p) => files.match(p)))).some((x) => x === undefined)) return;
  await pages.put(SHELL, new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }));
  await Promise.all((await files.keys()).filter((r) => !parts.includes(new URL(r.url).pathname)).map((r) => files.delete(r)));
}

/** A built file: its name says what is in it, so a kept one is never out of date. */
async function fileOf(path) {
  const files = await caches.open(FILES);
  const hit = await files.match(path);
  if (hit !== undefined) return hit;
  const r = await fetch(path);
  // A file that is gone is answered with the front page. That is not the file.
  if (r.ok && r.status === 200 && !isPage(r)) await files.put(path, r.clone());
  return r;
}

async function kept() {
  const pages = await caches.open(PAGES);
  const shell = await pages.match(SHELL);
  if (shell !== undefined) {
    const html = await shell.clone().text();
    const files = await caches.open(FILES);
    const parts = partsOf(html);
    const have = await Promise.all(parts.map((p) => files.match(p)));
    if (parts.length > 0 && have.every((x) => x !== undefined)) return shell;
  }
  // The host sends /offline.html on to /offline, and a browser refuses to open a kept page that was sent on.
  const offline = await pages.match(OFFLINE);
  return offline === undefined ? Response.error() : new Response(await offline.blob(), { headers: offline.headers });
}

async function page(event) {
  let r;
  try {
    r = await fetch(event.request);
  } catch {
    return kept();
  }
  const { pathname } = new URL(event.request.url);
  if (isPage(r) && (pathname === "/app" || pathname.startsWith("/app/")))
    event.waitUntil(
      r
        .clone()
        .text()
        .then(keep)
        .catch(() => undefined),
    );
  return r;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  if (request.mode === "navigate") event.respondWith(page(event));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(fileOf(url.pathname));
  else if (KEPT.includes(url.pathname)) event.respondWith(fetch(request).catch(() => caches.match(url.pathname).then((r) => r ?? Response.error())));
});

const text = (v, or) => (typeof v === "string" && v !== "" ? v : or);
self.addEventListener("push", (event) => {
  let m = {};
  try {
    m = event.data?.json() ?? {};
  } catch {
    // Something else pushed. A notification must still be shown, or the browser shows its own.
  }
  const body = [text(m.body, ""), text(m.label, "")].filter((x) => x !== "").join("\n");
  event.waitUntil(
    self.registration.showNotification(text(m.title, "Cognis"), {
      body,
      icon: "/brand/icon-192.png",
      badge: "/brand/badge-96.png",
      // The queue may send one twice; the same id replaces itself instead of buzzing again.
      tag: text(m.id, "cognis"),
      timestamp: typeof m.at === "number" ? m.at : Date.now(),
      requireInteraction: m.severity === "urgent",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (all) => {
      const open = all.find((c) => new URL(c.url).pathname.startsWith("/app"));
      if (open === undefined) return self.clients.openWindow("/app/alerts");
      await open.focus();
      return open.navigate("/app/alerts").catch(() => undefined);
    }),
  );
});
