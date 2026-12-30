import { Suspense, useEffect, type ReactNode } from "react";
import { Shell } from "./components/shell.js";
import { Loading } from "./components/ui.js";
import { signOut, useOnline } from "./hooks/actions.js";
import { useInbox } from "./hooks/queries.js";

// One workspace screen: its title in the tab, its content in the shell.

export function useTitle(part: string): void {
  useEffect(() => {
    document.title = `${part} · Cognis`;
  }, [part]);
}

export function Screen(props: { path: string; crumbs: readonly string[]; inspector?: ReactNode; toolbar?: ReactNode; children: ReactNode }): ReactNode {
  useTitle(props.crumbs[props.crumbs.length - 1] ?? "Workspace");
  const inbox = useInbox();
  const online = useOnline();
  const unread = inbox.state === "ready" ? inbox.data.filter((n) => !n.read).length : 0;
  return (
    <Shell path={props.path} crumbs={props.crumbs} inspector={props.inspector} toolbar={props.toolbar} unread={unread} online={online} onSignOut={() => void signOut()}>
      <Suspense fallback={<Loading label="Loading" />}>{props.children}</Suspense>
    </Shell>
  );
}
