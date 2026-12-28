import type { ReactNode } from "react";
import { newStrategy, type Traded } from "../domain/venue.js";
import { useLanguage } from "../hooks/queries.js";
import { Link } from "../components/shell.js";
import { SetupSketch } from "../components/sketch.js";
import { Failure, Skeleton } from "../components/ui.js";
import { LogoStack } from "../components/ui/TokenLogo.js";

/** Strategies to start from at one venue. All are strategy files. */
export function Starters(props: { at: Traded }): ReactNode {
  return props.at === "pumpfun" ? <Tokens /> : <Files at={props.at} />;
}

function Files(props: { at: Traded }): ReactNode {
  const lang = useLanguage("all");
  if (lang.state === "error") return <Failure what="The starters" error={lang.error} retry={lang.retry} />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {lang.state === "loading"
        ? Array.from({ length: 6 }, (_, i) => (
            <li key={i}>
              <Skeleton className="h-64 w-full" />
            </li>
          ))
        : lang.data.examples.map((e) => (
            <li key={e.id}>
              <Link to={newStrategy(props.at, e.id)} className="setup">
                <SetupSketch id={e.id} />
                <span className="mt-4 flex items-center justify-between gap-3">
                  <span className="text-large font-semibold">{e.title}</span>
                  <LogoStack symbols={marketsIn(e.source)} size={24} />
                </span>
                <span className="mt-0.5 block text-text-2">{e.idea}</span>
              </Link>
            </li>
          ))}
    </ul>
  );
}
/** The markets a starter names, to draw their logos. */
const marketsIn = (source: string): string[] => [...(/^universe = \[([^\]]*)\]/m.exec(source)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");

function Tokens(): ReactNode {
  const lang = useLanguage("all");
  if (lang.state === "error") return <Failure what="The starters" error={lang.error} retry={lang.retry} />;
  if (lang.state === "loading") return <Skeleton className="h-40 w-full" />;
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {lang.data.tokens.examples.map((p) => (
        <li key={p.id}>
          <Link to={newStrategy("pumpfun", p.id)} className="setup">
            <LogoStack symbols={["SOL"]} size={32} />
            <span className="mt-4 block text-large font-semibold">{p.title}</span>
            <span className="mt-0.5 block text-text-2">{p.idea}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
