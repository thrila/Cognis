import { useEffect, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Footer } from "./components/layout/Footer";
import { Header } from "./components/layout/Header";
import { ScrollManager } from "./components/layout/ScrollManager";
import { AppRoutes } from "./pages/routes";
import { router } from "./platform/router.js";
import WorkspaceApp from "./Workspace.js";

// Two halves share one address bar. The public pages (home, sample tapes, docs, legal) are
// react-router routes in the site's header and footer. Everything under /app is the workspace
// (Workspace.tsx), routed by platform/router.ts, which react-router drives.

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
    return <WorkspaceApp />;
  }
  return (
    <>
      <ScrollManager />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main" className="site-main focus:outline-none" tabIndex={-1}>
        <AppRoutes />
      </main>
      <Footer />
    </>
  );
}
