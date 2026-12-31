import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { PenLine } from "lucide-react";
import { Segmented, SliderField } from "../components/controls.js";
import { LevelChoice, RuleView } from "../components/setup.js";
import { Button, Failure, Skeleton } from "../components/ui.js";
import type { SetupRead } from "../api/schemas.js";
import { barMs } from "../domain/prices.js";
import { navigate } from "../hooks/actions.js";
import { useSetup, type SetupAsk } from "../hooks/queries.js";
import { drafts } from "../platform/drafts.js";

// Circled bars to a rule: what they did, at which line, how a trade ends, and every time it happened.
// Only then can the rule go to the editor, and only the person can save it there (MN-DL-4, MN-DL-5).

type Exits = NonNullable<SetupAsk["exits"]>;
const usual = (timeframe: string): Exits => ({ room: 0.5, reward: 1.5, hold: Math.round(86_400_000 / barMs(timeframe)) });

export function SetupPanel(props: { symbol: string; timeframe: string; marks: readonly number[] }): ReactNode {
  const [side, setSide] = useState<"long" | "short">("long");
  const [way, setWay] = useState<"bounce" | "break">("bounce");
  const [level, setLevel] = useState<string | null>(null);
  const ask: SetupAsk = { symbol: props.symbol, timeframe: props.timeframe, side, way, marks: [...props.marks] };
  const near = useSetup(JSON.stringify(ask));
  const read = near.state === "ready" ? near.data : null;
  // A line picked for other bars does not carry over to these.
  const chosen = read !== null && read.levels.some((l) => l.level === level) ? level : null;
  return (
    <section className="panel grid gap-5" aria-label="Your setup">
      <div className="flex flex-wrap gap-3">
        <Segmented
          label="You would"
          value={side}
          options={[
            { value: "long", label: "Buy there" },
            { value: "short", label: "Sell there" },
          ]}
          change={setSide}
        />
        <Segmented
          label="Because price"
          value={way}
          options={[
            { value: "bounce", label: "Bounced" },
            { value: "break", label: "Broke through" },
          ]}
          change={setWay}
        />
      </div>
      {near.state === "loading" ? <Skeleton className="h-24 w-full" /> : null}
      {near.state === "error" ? <Failure what="Your setup" error={near.error} retry={near.retry} /> : null}
      {read === null ? null : (
        <div className="grid gap-3">
          {read.levels.length === 0 ? null : <h2 className="text-large font-semibold">Which one did you see?</h2>}
          <LevelChoice read={read} chosen={chosen} choose={setLevel} />
        </div>
      )}
      {chosen === null ? null : <Rule key={`${side} ${way} ${chosen} ${props.timeframe}`} ask={{ ...ask, level: chosen }} />}
    </section>
  );
}

function Rule(props: { ask: SetupAsk }): ReactNode {
  const [exits, setExits] = useState<Exits>(() => usual(props.ask.timeframe));
  const settled = useDeferredValue(exits);
  const res = useSetup(JSON.stringify({ ...props.ask, exits: settled }));
  // The last answer stays, faded, while a slider moves: the page does not jump.
  const [last, setLast] = useState<SetupRead | null>(null);
  const fresh = res.state === "ready" ? res.data : null;
  useEffect(() => (fresh === null ? undefined : setLast(fresh)), [fresh]);
  const read = fresh ?? last;
  if (res.state === "error") return <Failure what="The rule" error={res.error} retry={res.retry} />;
  if (read === null) return <Skeleton className="h-40 w-full" />;
  const unit = read.exits?.unit ?? "";
  const source = fresh?.draft?.source;
  const day = usual(props.ask.timeframe).hold;
  const use = (): void => {
    if (source === undefined) return;
    drafts.put(source);
    navigate("/app/playbooks/new?from=setup");
  };
  return (
    <>
      <div className="grid gap-5 sm:grid-cols-3">
        <SliderField label="Stop past the wick" value={exits.room} min={0} max={3} step={0.1} show={(v) => `${v.toFixed(1)} ${unit}`} change={(room) => setExits({ ...exits, room })} />
        <SliderField label="Target" value={exits.reward} min={0.5} max={5} step={0.1} show={(v) => `${v.toFixed(1)}x the stop`} change={(reward) => setExits({ ...exits, reward })} />
        <SliderField label="Hold at most" value={exits.hold} min={1} max={Math.min(2_000, day * 5)} step={1} show={(v) => `${String(v)} bars`} change={(hold) => setExits({ ...exits, hold })} />
      </div>
      <div aria-busy={fresh === null} className={fresh === null ? "opacity-50" : undefined}>
        <RuleView read={read}>
          <div>
            <Button kind="primary" size="large" icon={PenLine} disabled={source === undefined} onClick={use}>
              Yes, that is my rule
            </Button>
          </div>
        </RuleView>
      </div>
    </>
  );
}
