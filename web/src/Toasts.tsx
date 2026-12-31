import { Bell, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { InboxItem } from "./api/schemas.js";
import { leadsTo, MOST, news } from "./domain/toasts.js";
import { useMarkRead, usePushAsk, usePushHere } from "./hooks/actions.js";
import { useInbox, usePushState } from "./hooks/queries.js";
import { Problem } from "./components/controls.js";
import { Link } from "./components/shell.js";
import { Button } from "./components/ui.js";

// News that lands while the app is open, in the corner, and once in the installed app the offer to hear it
// when it is closed (SPEC.md "Phone and desktop app (PWA) and push").

/** Long enough to read twice. An urgent one stays until it is closed. */
const SHOWN_MS = 8_000;

export function Toasts(props: { path: string }): ReactNode {
  const inbox = useInbox();
  const seen = useRef<Map<string, number> | null>(null);
  const [shown, setShown] = useState<readonly InboxItem[]>([]);
  // The Alerts screen shows them itself.
  const quiet = props.path === "/app/alerts";
  const data = inbox.state === "ready" ? inbox.data : null;
  useEffect(() => {
    if (data === null) return;
    const n = news(seen.current, data);
    seen.current = n.seen;
    if (n.show.length > 0 && !quiet) setShown((was) => [...n.show, ...was.filter((w) => n.show.every((x) => x.id !== w.id))].slice(0, MOST));
  }, [data, quiet]);
  const close = useCallback((id: string) => setShown((was) => was.filter((n) => n.id !== id)), []);
  return (
    <div className="toasts">
      <ul role="status" aria-label="New notifications">
        {quiet ? null : shown.map((n) => <Toast key={`${n.id}:${String(n.count)}`} item={n} close={close} />)}
      </ul>
      {quiet ? null : <Ask />}
    </div>
  );
}

function Toast(props: { item: InboxItem; close: (id: string) => void }): ReactNode {
  const { item, close } = props;
  const read = useMarkRead();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || item.severity === "urgent") return undefined;
    const t = window.setTimeout(() => close(item.id), SHOWN_MS);
    return () => window.clearTimeout(t);
  }, [held, item, close]);
  const opened = (): void => {
    close(item.id);
    void read.run([item.id]);
  };
  return (
    <li className="toast" data-severity={item.severity} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span className="grid min-w-0 flex-1" onClickCapture={opened}>
        <Link to={leadsTo(item) ?? "/app/alerts"} className="toast-to">
          <b>{item.title}</b>
          {item.body === "" ? null : <span>{item.body}</span>}
        </Link>
      </span>
      <button type="button" className="toast-x" aria-label="Close" onClick={() => close(item.id)}>
        <X aria-hidden size={16} />
      </button>
    </li>
  );
}

function Ask(): ReactNode {
  const { asks, later } = usePushAsk();
  return asks ? <AskNow later={later} /> : null;
}
function AskNow(props: { later: () => void }): ReactNode {
  const state = usePushState("all");
  const refresh = state.state === "ready" ? state.refresh : undefined;
  const again = useCallback(() => refresh?.(), [refresh]);
  const key = state.state === "ready" ? state.data.key : null;
  const p = usePushHere(key, again);
  if (key === null || p.here !== "off") return null;
  return (
    <section className="toast toast-ask" aria-label="Notifications">
      <Bell aria-hidden size={20} strokeWidth={1.75} />
      <div className="grid gap-3">
        <b>Hear it when Cognis is closed</b>
        <div className="flex gap-2">
          <Button kind="primary" busy={p.on.busy} onClick={() => void p.on.run()}>
            Turn on
          </Button>
          <Button kind="ghost" onClick={props.later}>
            Not now
          </Button>
        </div>
        <Problem error={p.on.error} />
      </div>
    </section>
  );
}
