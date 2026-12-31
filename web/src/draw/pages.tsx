import { StrictMode } from "react";
import { prerender } from "react-dom/static.edge";
import { App } from "../App.js";
import { router } from "../platform/router.js";

/**
 * The public pages that are drawn at build time (draw/build.ts), signed out and with nothing from the API in them:
 * what each says is there before any script is.
 */
export const DRAWN_PAGES: readonly { readonly path: string; readonly script: string; readonly title: string | null; readonly pictured?: true }[] = [
  { path: "/", script: "src/pages/LandingPage.tsx", title: null },
  { path: "/venues", script: "src/pages/ProgramsPage.tsx", title: "Venues and our guardrails", pictured: true },
  { path: "/leaderboard", script: "src/pages/PublicBoard.tsx", title: "Leaderboard", pictured: true },
  { path: "/tapes", script: "src/pages/TapesPage.tsx", title: "Tapes", pictured: true },
  { path: "/docs", script: "src/pages/DocsPage.tsx", title: "Docs", pictured: true },
  { path: "/paper", script: "src/pages/PaperPage.tsx", title: "Lite paper", pictured: true },
  { path: "/roadmap", script: "src/pages/RoadmapPage.tsx", title: "Roadmap", pictured: true },
  { path: "/app/sign-in", script: "src/pages/SignIn.tsx", title: "Sign in" },
  { path: "/privacy", script: "src/pages/Legal.tsx", title: "Privacy" },
  { path: "/terms", script: "src/pages/Legal.tsx", title: "Terms" },
];

export async function draw(path: string): Promise<string> {
  router.draw(path);
  const failed: unknown[] = [];
  const { prelude } = await prerender(
    <StrictMode>
      <App />
    </StrictMode>,
    // All of it in reading order: otherwise React puts long parts at the end, for a script to move into place.
    { onError: (e) => void failed.push(e), progressiveChunkSize: Number.POSITIVE_INFINITY },
  );
  const html = await new Response(prelude).text();
  // React leaves a hole where a part threw. A page with a hole must not ship.
  if (failed.length > 0) throw new Error(`${path} could not be drawn`, { cause: failed[0] });
  return html;
}
