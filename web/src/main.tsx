import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App.js";
import { install } from "./platform/install.js";
import { router } from "./platform/router.js";
import { spotlight } from "./platform/spotlight.js";
import { applyTheme, loadTheme } from "./platform/theme.js";
import { visits } from "./platform/visit.js";
import "@fontsource-variable/onest";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

applyTheme(loadTheme());
install.listen();
spotlight();
// Each page opened adds one to a daily total. The first call also reads where this tab came from,
// before a redirect takes that out of the address.
const count = (): void => visits.visit(router.get().path);
count();
router.subscribe(count);
// The service worker only in a build: in development it would keep files that are still changing.
// A drawn page starts this script after its load event, so the event may be over already.
const keepOffline = async (): Promise<void> => {
  const first = navigator.serviceWorker.controller === null;
  await navigator.serviceWorker.register("/sw.js");
  // This page came before there was a worker to keep it. Its files are in the browser already.
  if (first) (await navigator.serviceWorker.ready).active?.postMessage({ keep: window.location.pathname });
};
const offline = (): void => void keepOffline().catch(() => undefined);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  if (document.readyState === "complete") offline();
  else window.addEventListener("load", offline);
}

// After a deploy, an open tab may ask for a script that is gone. Reload once to get the new
// ones; if that was tried in the last minute, leave the error alone rather than loop.
window.addEventListener("vite:preloadError", () => {
  try {
    const last = Number(window.sessionStorage.getItem("cognis.reloaded") ?? "0");
    if (Date.now() - last < 60_000) return;
    window.sessionStorage.setItem("cognis.reloaded", String(Date.now()));
    window.location.reload();
  } catch {
    // No storage to remember the attempt in: do not risk a loop.
  }
});

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);
// A page drawn at build time (src/draw) is taken over as it stands, but only the page it was drawn for.
if (root.dataset["drawn"] === window.location.pathname) hydrateRoot(root, app);
else createRoot(root).render(app);
