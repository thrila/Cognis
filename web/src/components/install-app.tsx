import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Download } from "lucide-react";
import { install, type InstallWay } from "../platform/install.js";
import { buttonClass } from "./ui/Button";

const HOW: Readonly<Record<Exclude<InstallWay, "done" | "ask">, string>> = {
  ios: "Tap Share, then Add to Home Screen.",
  mac: "In Safari's File menu, choose Add to Dock.",
  menu: "Open your browser's menu and choose Install or Add to Home screen. If it is not there, use Chrome or Edge.",
};

/** The button that puts Cognis on this phone or computer. Where the browser cannot ask by itself, it says how. */
export function InstallApp(props: { size?: "md" | "lg"; variant?: "secondary" | "ghost"; className?: string }): ReactNode {
  const way = useSyncExternalStore(install.subscribe, install.way, () => "menu" as const);
  const [told, setTold] = useState(false);
  if (way === "done") return null;
  return (
    <span className="install-app">
      <button
        type="button"
        className={buttonClass(props.variant ?? "secondary", props.size ?? "lg", props.className)}
        aria-expanded={way === "ask" ? undefined : told}
        onClick={() => {
          if (way === "ask") void install.ask();
          else setTold(!told);
        }}
      >
        <Download aria-hidden="true" className="h-4 w-4" />
        Install app
      </button>
      {told && way !== "ask" ? (
        <span role="status" className="install-how">
          {HOW[way]}
        </span>
      ) : null}
    </span>
  );
}
