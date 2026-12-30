import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App.js";
import { install } from "./platform/install.js";
import { spotlight } from "./platform/spotlight.js";
import { applyTheme, loadTheme } from "./platform/theme.js";
import "@fontsource-variable/onest";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

applyTheme(loadTheme());
install.listen();
spotlight();
// The service worker only in a build: in development it would keep files that are still changing.
if (import.meta.env.PROD && "serviceWorker" in navigator) window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));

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
createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
