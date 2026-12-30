import { AsciiGround } from "./components/ascii.js";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Loading } from "./components/ui.js";
import { navigate } from "./hooks/actions.js";
import { useApiKey, useLocation, usePrivyOffer } from "./hooks/data.js";
import { DeploymentPage, DeskPage } from "./pages/Desk.js";
import { MarketPage } from "./pages/Market.js";
import { MarketsPage } from "./pages/Markets.js";
import { ScenariosPage } from "./pages/Scenarios.js";
import { BasketsPage } from "./pages/Baskets.js";
import { HuntPage, NewHuntPage } from "./pages/Hunts.js";
import { VenuesPage } from "./pages/Venues.js";
import { PortfolioPage } from "./pages/Portfolio.js";
import { LeaderboardPage } from "./pages/Leaderboard.js";
import { NewPlaybookPage, PlaybookPage, PlaybooksPage } from "./pages/Playbooks.js";
import { AlertsPage } from "./pages/Alerts.js";
import { CheckPage } from "./pages/Check.js";
import { AgentsPage } from "./pages/Connect.js";
import { StartPage } from "./pages/Start.js";
import { SignInPage } from "./pages/SignIn.js";
import { isToken, movedTo, onPumpfun, venueIn } from "./domain/venue.js";
import { match } from "./platform/router.js";
import { Screen, useTitle } from "./Screen.js";

const Lab = lazy(() => import("./Lab.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the lab's charts out of the desk

const PrivyHost = lazy(() => import("./components/privy.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, Privy is large and most visits never use it (MN-PV-4)

const Kit = lazy(() => import("./pages/Kit.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, a page for whoever is changing the look

// The workspace (/app): needs a key and sits in the shell. The trading screens are here; the
// stress lab is a script of its own (Lab.tsx).

export default function WorkspaceApp(): ReactNode {
  const { path, search } = useLocation();
  const signedIn = useApiKey() !== null;
  const { wanted: privyApp } = usePrivyOffer();
  const wantsSignIn = path === "/app/sign-in";

  useEffect(() => {
    // On the way out to a public page this store moves first; that is not a reason to bounce.
    if (path !== "/app" && !path.startsWith("/app/")) return;
    const wanted = new URLSearchParams(search).get("next");
    if (!wantsSignIn && !signedIn) navigate(path === "/app" ? "/app/sign-in" : `/app/sign-in?next=${encodeURIComponent(`${path}${search}`)}`);
    else if (wantsSignIn && signedIn) navigate(wanted !== null && /^\/app\/[\w/?=&%.~-]*$/.test(wanted) ? wanted : "/app/desk");
    else if (movedTo(path) !== null) navigate(movedTo(path) ?? "/app/desk");
    else if (path === "/app" || path === "/app/") navigate("/app/desk");
  }, [wantsSignIn, signedIn, path, search]);

  return (
    <div className="workspace">
      <AsciiGround />
      {wantsSignIn || !signedIn ? <SignIn /> : <Pages path={path} search={search} />}
      {privyApp === null ? null : (
        <Suspense fallback={null}>
          <PrivyHost appId={privyApp} />
        </Suspense>
      )}
    </div>
  );
}

function SignIn(): ReactNode {
  useTitle("Sign in");
  return <SignInPage />;
}

function Pages(props: { path: string; search: string }): ReactNode {
  const { path, search } = props;
  const deployment = match("/app/desk/:id", path);
  if (deployment !== null)
    return (
      <Screen path="/app/desk" crumbs={["Home", "Run"]}>
        <DeploymentPage key={deployment["id"]} id={deployment["id"] ?? ""} />
      </Screen>
    );
  if (path === "/app/playbooks/new")
    return (
      <Screen path="/app/playbooks" crumbs={["Strategies", "New strategy"]}>
        {venueIn(search) === "pumpfun" ? <NewHuntPage key={search} search={search} /> : <NewPlaybookPage search={search} />}
      </Screen>
    );
  if (path === "/app/ui")
    return (
      <Screen path={path} crumbs={["Interface parts"]}>
        <Suspense fallback={<Loading label="Loading" />}>
          <Kit />
        </Suspense>
      </Screen>
    );
  const playbook = match("/app/playbooks/:id", path);
  if (playbook !== null)
    return (
      <Screen path="/app/playbooks" crumbs={["Strategies", "Strategy"]}>
        {onPumpfun(playbook["id"] ?? "") ? <HuntPage key={playbook["id"]} id={playbook["id"] ?? ""} /> : <PlaybookPage key={playbook["id"]} id={playbook["id"] ?? ""} search={search} />}
      </Screen>
    );
  const market = match("/app/markets/:ref", path);
  if (market !== null)
    return (
      <Screen path="/app/markets" crumbs={["Markets", isToken(market["ref"] ?? "") ? "Token" : (market["ref"] ?? "")]}>
        <MarketPage key={market["ref"]} asset={market["ref"] ?? ""} />
      </Screen>
    );
  const simple: Record<string, [string, () => ReactNode]> = {
    "/app/desk": ["Home", () => <DeskPage />],
    "/app/playbooks": ["Strategies", () => <PlaybooksPage />],
    "/app/venues": ["Venues", () => <VenuesPage key={search} search={search} />],
    "/app/connect": ["Agents", () => <AgentsPage />],
    "/app/start": ["Set up", () => <StartPage key={search} venue={search.includes("venue=") ? venueIn(search) : null} />],
    "/app/alerts": ["Alerts", () => <AlertsPage search={search} />],
    "/app/check": ["Check a backtest", () => <CheckPage />],
    "/app/baskets": ["Baskets", () => <BasketsPage />],
    "/app/leaderboard": ["Leaderboard", () => <LeaderboardPage />],
    "/app/portfolio": ["Profile", () => <PortfolioPage />],
    "/app/markets": ["Markets", () => <MarketsPage key={search} search={search} />],
    "/app/scenarios": ["Scenarios", () => <ScenariosPage search={search} building={false} />],
    "/app/scenarios/new": ["New scenario", () => <ScenariosPage search={search} building />],
  };
  const page = simple[path];
  if (page !== undefined)
    return (
      <Screen path={path === "/app/baskets" || path === "/app/check" ? "/app/playbooks" : path} crumbs={path === "/app/baskets" || path === "/app/check" ? ["Strategies", page[0]] : path === "/app/scenarios/new" ? ["Scenarios", page[0]] : [page[0]]}>
        {page[1]()}
      </Screen>
    );
  return (
    <Suspense
      fallback={
        <Screen path={path} crumbs={["Loading"]}>
          <Loading label="Loading" />
        </Screen>
      }
    >
      <Lab path={path} search={search} />
    </Suspense>
  );
}
