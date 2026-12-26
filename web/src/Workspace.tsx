import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Loading } from "./components/ui.js";
import { navigate } from "./hooks/actions.js";
import { useApiKey, useLocation } from "./hooks/data.js";
import { DeploymentPage, DeskPage } from "./pages/Desk.js";
import { BasketsPage } from "./pages/Baskets.js";
import { DataPage } from "./pages/Data.js";
import { HuntPage, HuntsPage, NewHuntPage } from "./pages/Hunts.js";
import { VenuesPage } from "./pages/Venues.js";
import { LeaderboardPage } from "./pages/Leaderboard.js";
import { NewPlaybookPage, PlaybookPage, PlaybooksPage } from "./pages/Playbooks.js";
import { SignInPage } from "./pages/SignIn.js";
import { match } from "./platform/router.js";
import { Screen, useTitle } from "./Screen.js";

const Lab = lazy(() => import("./Lab.js")); // oxlint-disable-line house/no-dynamic-import -- fixed path, keeps the lab's charts out of the desk

// The workspace (/app): needs a key and sits in the shell. The trading screens are here; the
// stress lab is a script of its own (Lab.tsx).

export default function WorkspaceApp(): ReactNode {
  const { path, search } = useLocation();
  const signedIn = useApiKey() !== null;
  const wantsSignIn = path === "/app/sign-in";

  useEffect(() => {
    // On the way out to a public page this store moves first; that is not a reason to bounce.
    if (path !== "/app" && !path.startsWith("/app/")) return;
    const wanted = new URLSearchParams(search).get("next");
    if (!wantsSignIn && !signedIn) navigate(path === "/app" ? "/app/sign-in" : `/app/sign-in?next=${encodeURIComponent(`${path}${search}`)}`);
    else if (wantsSignIn && signedIn) navigate(wanted !== null && /^\/app\/[\w/?=&%.~-]*$/.test(wanted) ? wanted : "/app/desk");
    else if (path === "/app/garuda") navigate("/app/venues");
    else if (path === "/app" || path === "/app/") navigate("/app/desk");
  }, [wantsSignIn, signedIn, path, search]);

  return <div className="workspace">{wantsSignIn || !signedIn ? <SignIn /> : <Pages path={path} search={search} />}</div>;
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
        <NewPlaybookPage search={search} />
      </Screen>
    );
  const playbook = match("/app/playbooks/:id", path);
  if (playbook !== null)
    return (
      <Screen path="/app/playbooks" crumbs={["Strategies", "Strategy"]}>
        <PlaybookPage key={playbook["id"]} id={playbook["id"] ?? ""} search={search} />
      </Screen>
    );
  const hunt = path === "/app/hunts/new" ? null : match("/app/hunts/:id", path);
  if (hunt !== null)
    return (
      <Screen path="/app/hunts" crumbs={["Pump.fun", "Hunt"]}>
        <HuntPage key={hunt["id"]} id={hunt["id"] ?? ""} />
      </Screen>
    );
  if (path === "/app/hunts/new")
    return (
      <Screen path="/app/hunts" crumbs={["Pump.fun", "New hunt"]}>
        <NewHuntPage />
      </Screen>
    );
  const simple: Record<string, [string, () => ReactNode]> = {
    "/app/desk": ["Home", () => <DeskPage />],
    "/app/playbooks": ["Strategies", () => <PlaybooksPage />],
    "/app/hunts": ["Pump.fun", () => <HuntsPage />],
    "/app/venues": ["Venues", () => <VenuesPage />],
    "/app/baskets": ["Baskets", () => <BasketsPage />],
    "/app/leaderboard": ["Leaderboard", () => <LeaderboardPage />],
    "/app/data": ["Market data", () => <DataPage />],
  };
  const page = simple[path];
  if (page !== undefined)
    return (
      <Screen path={path} crumbs={[page[0]]}>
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
