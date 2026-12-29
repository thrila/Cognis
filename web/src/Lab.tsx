import type { ReactNode } from "react";
import { Button } from "./components/ui.js";
import { Screen } from "./Screen.js";
import { match } from "./platform/router.js";
import { ComparePage } from "./pages/Compare.js";
import { PoolScenariosPage, useStrategiesPage } from "./pages/Library.js";
import { useRunPage } from "./pages/RunView.js";
import { RunsPage } from "./pages/Runs.js";
import { useScenarioBuilderPage } from "./pages/ScenarioBuilder.js";

// Scenarios on recorded pools: their strategies, shocks and runs. Its own script, because its
// charts are the heaviest thing in the app and the rest does not need them.

export default function Lab(props: { path: string; search: string }): ReactNode {
  const run = match("/app/runs/:id", props.path);
  if (run !== null) return <RunScreen path={props.path} id={run["id"] ?? ""} />;
  if (props.path === "/app/strategies") return <StrategiesScreen search={props.search} />;
  if (props.path === "/app/scenarios/pools/new") return <ScenarioBuilderScreen />;
  const simple: Record<string, [string, () => ReactNode]> = {
    "/app/runs": ["Runs", () => <RunsPage />],
    "/app/compare": ["Compare", () => <ComparePage search={props.search} />],
    "/app/scenarios/pools": ["Recorded pools", () => <PoolScenariosPage search={props.search} />],
  };
  const page = simple[props.path];
  return (
    <Screen path={page === undefined ? props.path : "/app/scenarios"} crumbs={page === undefined ? ["Not found"] : ["Scenarios", page[0]]}>
      {page === undefined ? <NotFound /> : page[1]()}
    </Screen>
  );
}

function RunScreen(props: { path: string; id: string }): ReactNode {
  const page = useRunPage(props.id);
  return (
    <Screen path="/app/scenarios" crumbs={["Scenarios", "Runs", page.crumb]} inspector={page.inspector ?? undefined} toolbar={page.toolbar ?? undefined}>
      {page.canvas}
    </Screen>
  );
}

function StrategiesScreen(props: { search: string }): ReactNode {
  const page = useStrategiesPage(props.search);
  return (
    <Screen path="/app/playbooks" crumbs={["Strategies", "For recorded pools"]} inspector={page.inspector}>
      {page.canvas}
    </Screen>
  );
}

function ScenarioBuilderScreen(): ReactNode {
  const page = useScenarioBuilderPage();
  return (
    <Screen path="/app/scenarios" crumbs={["Scenarios", "Recorded pools", "New scenario"]} inspector={page.inspector ?? undefined} toolbar={page.toolbar ?? undefined}>
      {page.canvas}
    </Screen>
  );
}

function NotFound(): ReactNode {
  return (
    <div className="grid justify-items-start gap-4 p-6">
      <h1 className="text-head font-semibold">Page not found</h1>
      <p className="text-text-2">The link may be old.</p>
      <Button kind="primary" href="/app/desk">
        Go to Home
      </Button>
    </div>
  );
}
