import { useState, type ReactNode } from "react";
import { PenLine } from "lucide-react";
import { Segmented } from "../components/controls.js";
import { LevelChoice, RuleView } from "../components/setup.js";
import { Button, Failure, Skeleton } from "../components/ui.js";
import { navigate } from "../hooks/actions.js";
import { useSetup, type SetupAsk } from "../hooks/queries.js";
import { drafts } from "../platform/drafts.js";

// Circled bars to a rule, in three steps: which way, which level, and every time it happened. Only
// then can the rule go to the editor, and only the person can save it there (MN-DL-4, MN-DL-5).

export function SetupPanel(props: { symbol: string; timeframe: string; marks: readonly number[] }): ReactNode {
  const [side, setSide] = useState<"long" | "short">("long");
  const [level, setLevel] = useState<string | null>(null);
  const ask: SetupAsk = { symbol: props.symbol, timeframe: props.timeframe, side, marks: [...props.marks] };
  const near = useSetup(JSON.stringify(ask));
  const read = near.state === "ready" ? near.data : null;
  // A level picked for other bars does not carry over to these.
  const chosen = read !== null && read.levels.some((l) => l.level === level) ? level : null;
  return (
    <section className="panel grid gap-5" aria-label="Your setup">
      <Segmented
        label="You would"
        value={side}
        options={[
          { value: "long", label: "Buy there" },
          { value: "short", label: "Sell there" },
        ]}
        change={setSide}
      />
      {near.state === "loading" ? <Skeleton className="h-24 w-full" /> : null}
      {near.state === "error" ? <Failure what="Your setup" error={near.error} retry={near.retry} /> : null}
      {read === null ? null : (
        <div className="grid gap-3">
          {read.levels.length === 0 ? null : <h2 className="text-large font-semibold">Which one did you see?</h2>}
          <LevelChoice read={read} chosen={chosen} choose={setLevel} />
        </div>
      )}
      {chosen === null ? null : <Rule ask={{ ...ask, level: chosen }} />}
    </section>
  );
}

function Rule(props: { ask: SetupAsk }): ReactNode {
  const res = useSetup(JSON.stringify(props.ask));
  if (res.state === "loading") return <Skeleton className="h-40 w-full" />;
  if (res.state === "error") return <Failure what="The rule" error={res.error} retry={res.retry} />;
  const source = res.data.draft?.source;
  const use = (): void => {
    if (source === undefined) return;
    drafts.put(source);
    navigate("/app/playbooks/new?from=setup");
  };
  return (
    <RuleView read={res.data}>
      {source === undefined ? null : (
        <div>
          <Button kind="primary" size="large" icon={PenLine} onClick={use}>
            Yes, that is my rule
          </Button>
        </div>
      )}
    </RuleView>
  );
}
