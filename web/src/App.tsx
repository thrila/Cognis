import { Ground } from "./components/ground.js";
import { Spinner } from "./components/ui/Spinner.js";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Footer } from "./components/layout/Footer";
import { Header } from "./components/layout/Header";
import { ScrollManager } from "./components/layout/ScrollManager";
import { AppRoutes } from "./pages/routes";
import { router } from "./platform/router.js";

const WorkspaceApp = lazy(() => import("./Workspace.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the workspace out of the public pages

// Two halves share one address bar. The public pages (home, tapes, docs, legal) are
// react-router routes in the site's header and footer. Everything under /app is the workspace
// (Workspace.tsx), routed by platform/router.ts, which react-router drives.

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
  const location = useLocation();
  const goTo = useNavigate();
  useEffect(() => {
    router.bind((to, replace) => {
      void goTo(to, { replace });
    });
  }, [goTo]);
  useEffect(() => {
    router.sync();
  }, [location.pathname, location.search]);

  if (location.pathname === "/app" || location.pathname.startsWith("/app/")) {
    return (
      <Suspense fallback={<Boot />}>
        <WorkspaceApp />
      </Suspense>
    );
  }
  return (
    <>
      <ScrollManager />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" className="site-main focus:outline-none" tabIndex={-1}>
        {location.pathname === "/" ? null : <Ground />}
        <Suspense fallback={<Boot />}>
          <AppRoutes />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}
