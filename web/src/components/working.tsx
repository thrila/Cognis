import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Spinner } from "./ui/Spinner.js";

// Shown while something long runs: the spinner, the steps it is really on, and the seconds gone.

export function Working(props: { title: string; steps: readonly { label: string; state: "done" | "now" | "next" }[]; note?: string }): ReactNode {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const from = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="working ink">
      <div className="working-top">
        <Spinner size={48} />
        <p role="status" className="display">
          {props.title}
        </p>
        <span className="num text-text-2" aria-hidden>
          {seconds} s
        </span>
      </div>
      <ol>
        {props.steps.map((s) => (
          <li key={s.label} data-state={s.state}>
            <i aria-hidden>{s.state === "done" ? <Check size={16} strokeWidth={2.5} /> : s.state === "now" ? <Spinner /> : null}</i>
            {s.label}
          </li>
        ))}
      </ol>
      {props.note === undefined ? null : <p className="text-note text-text-2">{props.note}</p>}
    </div>
  );
}
