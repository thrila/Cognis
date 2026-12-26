import { useEffect, type ReactNode } from "react";
import { Shell } from "./components/shell.js";
import { signOut } from "./hooks/actions.js";

// One workspace screen: its title in the tab, its content in the shell.

export function useTitle(part: string): void {
  useEffect(() => {
    document.title = `${part} · Cognis`;
  }, [part]);
}

export function Screen(props: { path: string; crumbs: readonly string[]; inspector?: ReactNode; toolbar?: ReactNode; children: ReactNode }): ReactNode {
  useTitle(props.crumbs[props.crumbs.length - 1] ?? "Workspace");
  return (
    <Shell path={props.path} crumbs={props.crumbs} inspector={props.inspector} toolbar={props.toolbar} onSignOut={signOut}>
      {props.children}
    </Shell>
  );
}
