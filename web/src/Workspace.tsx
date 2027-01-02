import { Ground } from "./components/ground.js";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Toasts } from "./Toasts.js";
import { Loading } from "./components/ui.js";
import { navigate } from "./hooks/actions.js";
import { useApiKey, useLocation, usePrivyOffer } from "./hooks/data.js";
import { isToken, movedTo, onPumpfun, venueIn } from "./domain/venue.js";
import { match } from "./platform/router.js";
import { Screen, useTitle } from "./Screen.js";

// Each screen is a script of its own, so opening one does not wait for the rest.
const DeploymentPage = lazy(async () => ({ default: (await import("./pages/Desk.js")).DeploymentPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const DeskPage = lazy(async () => ({ default: (await import("./pages/Desk.js")).DeskPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const MarketPage = lazy(async () => ({ default: (await import("./pages/Market.js")).MarketPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const MarketsPage = lazy(async () => ({ default: (await import("./pages/Markets.js")).MarketsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const ScenariosPage = lazy(async () => ({ default: (await import("./pages/Scenarios.js")).ScenariosPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const BasketsPage = lazy(async () => ({ default: (await import("./pages/Baskets.js")).BasketsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const HuntPage = lazy(async () => ({ default: (await import("./pages/Hunts.js")).HuntPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const NewHuntPage = lazy(async () => ({ default: (await import("./pages/Hunts.js")).NewHuntPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const VenuesPage = lazy(async () => ({ default: (await import("./pages/Venues.js")).VenuesPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const PortfolioPage = lazy(async () => ({ default: (await import("./pages/Portfolio.js")).PortfolioPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const LeaderboardPage = lazy(async () => ({ default: (await import("./pages/Leaderboard.js")).LeaderboardPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const NewPlaybookPage = lazy(async () => ({ default: (await import("./pages/Playbooks.js")).NewPlaybookPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const PlaybookPage = lazy(async () => ({ default: (await import("./pages/Playbooks.js")).PlaybookPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const PlaybooksPage = lazy(async () => ({ default: (await import("./pages/Playbooks.js")).PlaybooksPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const AlertsPage = lazy(async () => ({ default: (await import("./pages/Alerts.js")).AlertsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const CheckPage = lazy(async () => ({ default: (await import("./pages/Check.js")).CheckPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const AgentsPage = lazy(async () => ({ default: (await import("./pages/Connect.js")).AgentsPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const StartPage = lazy(async () => ({ default: (await import("./pages/Start.js")).StartPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const GrowthPage = lazy(async () => ({ default: (await import("./pages/Growth.js")).GrowthPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
const SignInPage = lazy(async () => ({ default: (await import("./pages/SignIn.js")).SignInPage })); // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen

const Lab = lazy(() => import("./Lab.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the lab's charts out of the desk

const PrivyHost = lazy(() => import("./components/privy.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, Privy is large and most visits never use it (MN-PV-4)

const Kit = lazy(() => import("./pages/Kit.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, a page for whoever is changing the look

/** The screens people open next, fetched one after another once the first one has settled. */
const NEXT: readonly (() => Promise<unknown>)[] = [
  () => import("./pages/Desk.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Playbooks.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Markets.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Market.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Scenarios.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Venues.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Connect.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Alerts.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Leaderboard.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
  () => import("./pages/Portfolio.js"), // oxlint-disable-line house/no-dynamic-import -- fixed path, one script per screen
];
function useScreensAhead(signedIn: boolean): void {
  useEffect(() => {
    const thrifty = "connection" in navigator && typeof navigator.connection === "object" && navigator.connection !== null && "saveData" in navigator.connection && navigator.connection.saveData === true;
    if (!signedIn || thrifty) return undefined;
    let stop = false;
    const fetchAll = async (): Promise<void> => {
      for (const load of NEXT) {
        if (stop) return;
        await load();
      }
    };
    // A screen that did not come is asked for again when it is opened, and that says what went wrong.
    const id = window.setTimeout(() => void fetchAll().catch(() => undefined), 3_000);
    return () => {
      stop = true;
      window.clearTimeout(id);
    };
  }, [signedIn]);
}

// The workspace (/app): needs a key and sits in the shell.

export default function WorkspaceApp(): ReactNode {
  const { path, search } = useLocation();
  const signedIn = useApiKey() !== null;
  const { wanted: privyApp } = usePrivyOffer();
  const wantsSignIn = path === "/app/sign-in";
  useScreensAhead(signedIn);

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
      <Ground />
      {wantsSignIn || !signedIn ? <SignIn /> : <Pages path={path} search={search} />}
      {signedIn && !wantsSignIn ? <Toasts path={path} /> : null}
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
    "/app/growth": ["Growth", () => <GrowthPage />],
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
