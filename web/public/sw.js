// Cognis's service worker (SPEC.md "Phone and desktop app (PWA) and push").
// It does two things: show the notifications sent to this device, and open the app without a
// connection. It never touches /api, /mcp or /admin (MN-PWA-1).
//
// MN-PWA-2, a page and its scripts from one build. A kept page names its scripts, whose names are made
// from what is in them, so it can only ever be opened with its own. It is opened only when all of them
// are kept too. The app (/app) always comes from the network when there is one. The public pages, which are
// drawn when the site is built and say nothing about anyone, open from what is kept, and the newest is
// fetched behind them for the next visit.

const PAGES = "cognis-pages-1";
const FILES = "cognis-files-1";
const SHELL = "/__shell";
const DRAWN = ["/", "/venues", "/leaderboard", "/tapes", "/docs", "/paper", "/roadmap", "/privacy", "/terms"];
const OFFLINE = "/offline.html";
const KEPT = [OFFLINE, "/brand/cognis-mark-light.webp", "/brand/cognis-mark-dark.webp", "/brand/icon-192.png"];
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
/** The files a page asks for. A drawn page has them in its own small script and styles. */
const partsOf = (html) => [...new Set([...html.matchAll(html.includes(" data-drawn=") ? /["(](\/assets\/[^"()?#]+)/g : /(?:src|href)="(\/assets\/[^"?#]+)"/g)].map((m) => m[1]))];

/** Keep a page for later, once all its files are here: until then the page before it stays, whole. */
async function keep(name, html) {
  const pages = await caches.open(PAGES);
  const files = await caches.open(FILES);
  const was = await (await pages.match(name))?.text();
  const parts = partsOf(html);
  await Promise.all(parts.map((p) => fileOf(p)));
  if (was === html || (await Promise.all(parts.map((p) => files.match(p)))).some((x) => x === undefined)) return;
  // Its files are named beside it, so opening it does not mean reading it through first.
  await pages.put(name, new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "x-files": JSON.stringify(parts) } }));
  if (was === undefined) return;
  // A new build: only what some kept page still needs stays.
  const kept = await Promise.all([SHELL, ...DRAWN].map(async (n) => (await (await pages.match(n))?.text()) ?? ""));
  const needed = new Set(kept.flatMap(partsOf));
  await Promise.all((await files.keys()).filter((r) => !needed.has(new URL(r.url).pathname)).map((r) => files.delete(r)));
}

/** A kept page with every one of its files, or nothing. */
async function whole(name) {
  const page = await (await caches.open(PAGES)).match(name);
  if (page === undefined) return undefined;
  const parts = JSON.parse(page.headers.get("x-files") ?? "[]");
  // One look at everything there is: asking for each of forty files took most of a second on a slow phone.
  const have = new Set((await (await caches.open(FILES)).keys()).map((r) => new URL(r.url).pathname));
  return parts.length > 0 && parts.every((p) => have.has(p)) ? page : undefined;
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

async function offline() {
  // The host sends /offline.html on to /offline, and a browser refuses to open a kept page that was sent on.
  const r = await (await caches.open(PAGES)).match(OFFLINE);
  return r === undefined ? Response.error() : new Response(await r.blob(), { headers: r.headers });
}

/** The page from the network, kept under a name when it is the one the name is for. */
async function fresh(event, request, name, isIt) {
  const r = await fetch(request);
  if (isPage(r))
    event.waitUntil(
      r
        .clone()
        .text()
        .then((html) => (isIt(html) ? keep(name, html) : undefined))
        .catch(() => undefined),
    );
  return r;
}
const drawnFor = (path) => (html) => html.includes(` data-drawn="${path}"`);
const isShell = (html) => !html.includes(" data-drawn=");

async function page(event) {
  const { pathname } = new URL(event.request.url);
  if (DRAWN.includes(pathname)) {
    const hit = await whole(pathname);
    const next = fresh(event, event.request, pathname, drawnFor(pathname));
    if (hit === undefined) return next.catch(async () => (await whole(SHELL)) ?? offline());
    event.waitUntil(next.catch(() => undefined));
    return hit;
  }
  const app = pathname === "/app" || pathname.startsWith("/app/");
  try {
    return await (app ? fresh(event, event.request, SHELL, isShell) : fetch(event.request));
  } catch {
    return (await whole(SHELL)) ?? offline();
  }
}

/** The page that was open before this worker was: asked for again, so the next visit has it. */
self.addEventListener("message", (event) => {
  const path = event.data?.keep;
  if (DRAWN.includes(path)) event.waitUntil(fresh(event, path, path, drawnFor(path)).catch(() => undefined));
});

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
  const told = self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => all.forEach((c) => c.postMessage("inbox")));
  const shown = self.registration.showNotification(text(m.title, "Cognis"), {
      body,
      icon: "/brand/icon-192.png",
      badge: "/brand/badge-96.png",
      // The queue may send one twice; the same id replaces itself instead of buzzing again.
      tag: text(m.id, "cognis"),
      timestamp: typeof m.at === "number" ? m.at : Date.now(),
      requireInteraction: m.severity === "urgent",
    });
  // An open page hears it too. Showing it never waits for that, or fails with it.
  event.waitUntil(Promise.all([shown, told.catch(() => undefined)]));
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
