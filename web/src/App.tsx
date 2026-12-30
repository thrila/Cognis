import { Ground } from "./components/ground.js";
import { Spinner } from "./components/ui/Spinner.js";
import { lazy, Suspense, type ReactNode } from "react";
import { Footer } from "./components/layout/Footer";
import { Header } from "./components/layout/Header";
import { ScrollManager } from "./components/layout/ScrollManager";
import { Here, useShownLocation } from "./hooks/location.js";
import { AppRoutes } from "./pages/routes";

const WorkspaceApp = lazy(() => import("./Workspace.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the workspace out of the public pages

// Two halves share one address bar (platform/router.ts). The public pages (home, tapes, docs,
// legal) sit in the site's header and footer. Everything under /app is the workspace (Workspace.tsx).

/** The same logo and spinner index.html shows, so the two waits read as one. */
function Boot() {
  return (
    <div className="boot" role="status" aria-label="Loading">
      <b />
      <Spinner size={28} />
    </div>
  );
}

export function App(): ReactNode {
  const here = useShownLocation();
  if (here.path === "/app" || here.path.startsWith("/app/")) {
    return (
      <Suspense fallback={<Boot />}>
        <WorkspaceApp />
      </Suspense>
    );
  }
  return (
    <Here value={here}>
      <ScrollManager />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" className="site-main focus:outline-none" tabIndex={-1}>
        {here.path === "/" ? null : <Ground />}
        <Suspense fallback={<Boot />}>
          <AppRoutes />
        </Suspense>
      </main>
      <Footer />
    </Here>
  );
}
