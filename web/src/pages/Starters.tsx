import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { newStrategy, type Traded } from "../domain/venue.js";
import { useLanguage } from "../hooks/queries.js";
import { Link } from "../components/shell.js";
import { Failure, Skeleton } from "../components/ui.js";
import { LogoStack } from "../components/ui/TokenLogo.js";

/** The one file to start from at a venue. Anything else is the person's own agent's to write. */
export function Starter(props: { at: Traded }): ReactNode {
  const lang = useLanguage("all");
  if (lang.state === "error") return <Failure what="The example" error={lang.error} retry={lang.retry} />;
  if (lang.state === "loading") return <Skeleton className="h-20 w-full" />;
  const e = (props.at === "pumpfun" ? lang.data.tokens.examples : lang.data.examples)[0];
  if (e === undefined) return null;
  return (
    <Link to={newStrategy(props.at, e.id)} className="need-row">
      <span className="flex min-w-0 items-center gap-4">
        <LogoStack symbols={props.at === "pumpfun" ? ["SOL"] : marketsIn(e.source)} size={28} />
        <span className="min-w-0">
          <b className="block">{e.title}</b>
          <span className="block text-text-2">{e.idea}</span>
        </span>
      </span>
      <ArrowRight aria-hidden size={18} strokeWidth={1.75} className="shrink-0" />
    </Link>
  );
}
/** The markets a file names, to draw their logos. */
const marketsIn = (source: string): string[] => [...(/^universe = \[([^\]]*)\]/m.exec(source)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
