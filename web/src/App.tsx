import { useEffect, type ReactNode } from "react";
import { Shell } from "./components/shell.js";
import { signOut, navigate } from "./hooks/actions.js";
import { useApiKey, useLocation } from "./hooks/data.js";
import { match } from "./platform/router.js";
import { ComparePage } from "./pages/Compare.js";
import { useConnectPage } from "./pages/Connect.js";
import { HomePage } from "./pages/Home.js";
import { PrivacyPage, TermsPage } from "./pages/Legal.js";
import { PoolsPage, ScenariosPage, useStrategiesPage } from "./pages/Library.js";
import { useRunPage } from "./pages/RunView.js";
import { RunsPage } from "./pages/Runs.js";
import { useScenarioBuilderPage } from "./pages/ScenarioBuilder.js";
import { SignInPage } from "./pages/SignIn.js";

// Routes. "/" is the home page; everything under /app needs a key and sits in the shell.

const TITLE = (part: string): string => `${part} · Cognis`;

function useTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export function App(): ReactNode {
  const { path, search } = useLocation();
  const key = useApiKey();
  const signedIn = key !== null;

  const appPath = path.startsWith("/app");
  const wantsSignIn = path === "/app/sign-in";
  useEffect(() => {
    if (appPath && !wantsSignIn && !signedIn) navigate("/app/sign-in");
    else if (wantsSignIn && signedIn) navigate("/app/runs");
    else if (path === "/app" || path === "/app/") navigate("/app/runs");
  }, [appPath, wantsSignIn, signedIn, path]);

  if (path === "/privacy") return <Titled title={TITLE("Privacy")}>{<PrivacyPage />}</Titled>;
  if (path === "/terms") return <Titled title={TITLE("Terms")}>{<TermsPage />}</Titled>;
  if (!appPath) return <Titled title="Cognis: stress-test your trading strategy before you risk a cent">{<HomePage signedIn={signedIn} />}</Titled>;
  if (wantsSignIn || !signedIn) return <Titled title={TITLE("Sign in")}>{<SignInPage />}</Titled>;
  return <Workspace path={path} search={search} />;
}

function Titled(props: { title: string; children: ReactNode }): ReactNode {
  useTitle(props.title);
  return props.children;
}

function Workspace(props: { path: string; search: string }): ReactNode {
  const run = match("/app/runs/:id", props.path);
  if (run !== null) return <RunScreen path={props.path} id={run["id"] ?? ""} />;
  if (props.path === "/app/connect") return <ConnectScreen path={props.path} />;
  if (props.path === "/app/strategies") return <StrategiesScreen path={props.path} />;
  if (props.path === "/app/scenarios/new") return <ScenarioBuilderScreen />;
  const simple: Record<string, [string, () => ReactNode]> = {
    "/app/runs": ["Runs", () => <RunsPage />],
    "/app/compare": ["Compare", () => <ComparePage search={props.search} />],
    "/app/pools": ["Pools & tapes", () => <PoolsPage />],
    "/app/scenarios": ["Scenarios", () => <ScenariosPage search={props.search} />],
  };
  const page = simple[props.path];
  return (
    <Screen path={props.path} crumbs={[page?.[0] ?? "Not found"]}>
      {page === undefined ? <NotFound /> : page[1]()}
    </Screen>
  );
}

function Screen(props: { path: string; crumbs: readonly string[]; inspector?: ReactNode; toolbar?: ReactNode; children: ReactNode }): ReactNode {
  useTitle(TITLE(props.crumbs[props.crumbs.length - 1] ?? "Cognis"));
  return (
    <Shell path={props.path} crumbs={props.crumbs} inspector={props.inspector} toolbar={props.toolbar} onSignOut={signOut}>
      {props.children}
    </Shell>
  );
}

function RunScreen(props: { path: string; id: string }): ReactNode {
  const page = useRunPage(props.id);
  return (
    <Screen path="/app/runs" crumbs={["Runs", page.crumb]} inspector={page.inspector ?? undefined} toolbar={page.toolbar ?? undefined}>
      {page.canvas}
    </Screen>
  );
}

function ConnectScreen(props: { path: string }): ReactNode {
  const page = useConnectPage();
  return (
    <Screen path={props.path} crumbs={["Connect an agent"]} inspector={page.inspector}>
      {page.canvas}
    </Screen>
  );
}

function StrategiesScreen(props: { path: string }): ReactNode {
  const page = useStrategiesPage();
  return (
    <Screen path={props.path} crumbs={["Strategies"]} inspector={page.inspector}>
      {page.canvas}
    </Screen>
  );
}

function ScenarioBuilderScreen(): ReactNode {
  const page = useScenarioBuilderPage();
  return (
    <Screen path="/app/scenarios" crumbs={["Scenarios", "New scenario"]} inspector={page.inspector ?? undefined} toolbar={page.toolbar ?? undefined}>
      {page.canvas}
    </Screen>
  );
}

function NotFound(): ReactNode {
  return (
    <div className="p-6">
      <h1 className="text-[20px] font-semibold">Page not found</h1>
      <p className="text-text-2">That address is not part of Cognis. Use the navigation to find your way.</p>
    </div>
  );
}
