import { useEffect, useId, useState, type ReactNode } from "react";
import { Check, Copy, Play, RotateCcw } from "lucide-react";
import { Facts, Meter, PageHead, Problem, Segmented, SliderField, Switch, Tabs } from "../components/controls.js";
import { PumpTrack, StepTrack } from "../components/path.js";
import { Badge, Button, Empty, Failure, Loading, Metric, Signed, Stale } from "../components/ui.js";
import { contrast, CORNERS, LIMITS, lookCss, PLAIN, TYPE, type Look } from "../domain/look.js";
import { useLook } from "../hooks/data.js";
import { token } from "../platform/theme.js";

// Every shared part in every state, and the tokens they are built from (/app/ui). Not in the
// menu: it is for whoever is changing the look. Every figure on it is simulated.

const SURFACES = ["bg", "surface", "surface-2"] as const;
const WORDS = ["text", "text-2", "accent-text", "gain", "loss", "warn"] as const;
const ERROR = { code: "example", message: "The venue did not answer.", fix: "Try again in a minute." };
const percent = (v: number): string => `${String(v)}%`;

export default function Kit(): ReactNode {
  return (
    <div className="screen">
      <PageHead title="Interface parts">Examples only. Changes here show on every page until you reload.</PageHead>
      <Adjust />
      <Part name="Colour">
        <Colours />
      </Part>
      <Part name="Type">
        <ul className="divide-y divide-border border-y border-border">
          {Object.keys(TYPE).map((n) => (
            <li key={n} className="flex items-baseline gap-6 py-2">
              <span className="w-20 shrink-0 text-note text-text-2">{n}</span>
              <span className="truncate" style={{ fontSize: `var(--fs-${n})`, lineHeight: 1.3 }}>
                Equity $5,120.40
              </span>
            </li>
          ))}
        </ul>
      </Part>
      <Part name="Corners">
        <ul className="flex flex-wrap gap-4">
          {Object.keys(CORNERS).map((n) => (
            <li key={n} className="text-center text-note text-text-2">
              <span className="mb-2 block h-16 w-24 border border-control-border bg-surface" style={{ borderRadius: `var(--r-${n})` }} />
              {n}
            </li>
          ))}
        </ul>
      </Part>
      <Part name="Buttons">
        <div className="grid gap-4">
          {(["primary", "secondary", "ghost", "destructive"] as const).map((kind) => (
            <div key={kind} className="flex flex-wrap items-center gap-3">
              <Button kind={kind}>Start on paper</Button>
              <Button kind={kind} icon={Play}>
                Start on paper
              </Button>
              <Button kind={kind} busy>
                Starting
              </Button>
              <Button kind={kind} disabled>
                Start on paper
              </Button>
              <Button kind={kind} size="large">
                Start on paper
              </Button>
            </div>
          ))}
        </div>
      </Part>
      <Part name="Badges">
        <div className="flex flex-wrap gap-2">
          <Badge>Paper</Badge>
          <Badge tone="accent">Available</Badge>
          <Badge tone="gain">Connected</Badge>
          <Badge tone="warn">Live</Badge>
          <Badge tone="loss">Stopped</Badge>
          <Badge tone="accent" live>
            Running
          </Badge>
        </div>
      </Part>
      <Part name="Controls">
        <Controls />
      </Part>
      <Part name="Figures">
        <Facts items={[{ label: "Equity", value: "$5,120.40", hint: "from $5,000" }, { label: "Closed trades", value: "14" }, { label: "Open", value: "1 of 3" }]} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Metric label="Profit">
            <Signed value="12040" text="$120.40" />
          </Metric>
          <Metric label="Worst day">
            <Signed value="-3810" text="$38.10" />
          </Metric>
        </div>
        <Meter label="Time on paper" value={62} left="12 hours on paper" right="4 h 33 m left" live />
        <Meter label="Closed trades" value={100} left="Closed trades" right="14 of 10" done />
      </Part>
      <Part name="Progress">
        <StepTrack standing={{ stage: "paper", tradable: false, onPaper: true, live: false }} />
        <PumpTrack done={["build"]} next="paper" />
      </Part>
      <Part name="Waiting, empty and wrong">
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="panel">
            <Loading label="Example of loading" rows={3} />
          </div>
          <div className="panel">
            <Empty icon={Play} title="No strategies yet" action={<Button kind="primary">Build one</Button>} />
          </div>
          <Failure what="The accounts" error={ERROR} retry={() => undefined} />
          <div className="grid gap-3">
            <Stale error={ERROR} />
            <Problem error={ERROR} />
          </div>
        </div>
      </Part>
    </div>
  );
}

function Part(props: { name: string; children: ReactNode }): ReactNode {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid grid-cols-1 gap-5">
      <h2 id={id} className="section-h !mb-0">
        {props.name}
      </h2>
      {props.children}
    </section>
  );
}

/** Rounder, larger, roomier: the whole app at once, and the tokens to keep it. */
function Adjust(): ReactNode {
  const [look, setLook] = useLook();
  const [copied, setCopied] = useState(false);
  const change = (part: Partial<Look>): void => {
    setCopied(false);
    setLook({ ...look, ...part });
  };
  const css = lookCss(look);
  const field = (key: keyof Look, label: string): ReactNode => <SliderField label={label} value={look[key]} min={LIMITS[key][0]} max={LIMITS[key][1]} step={5} show={percent} change={(v) => change({ [key]: v })} />;
  return (
    <section aria-label="Adjust the look" className="panel grid gap-5">
      <div className="grid gap-6 md:grid-cols-3">
        {field("type", "Text size")}
        {field("corners", "Corners")}
        {field("space", "Space")}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button icon={copied ? Check : Copy} disabled={css === ""} onClick={() => void navigator.clipboard.writeText(css).then(() => setCopied(true), () => setCopied(false))}>
          {copied ? "Copied" : "Copy as tokens"}
        </Button>
        <Button kind="ghost" icon={RotateCcw} disabled={css === ""} onClick={() => change(PLAIN)}>
          Reset
        </Button>
      </div>
    </section>
  );
}

function Colours(): ReactNode {
  // Read after drawing, and again when the theme changes under it.
  const [hex, setHex] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => {
    const read = (): void => setHex(Object.fromEntries([...SURFACES, ...WORDS].map((n) => [n, token(`--${n}`)])));
    read();
    const theme = new MutationObserver(read);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    system.addEventListener("change", read);
    return () => {
      theme.disconnect();
      system.removeEventListener("change", read);
    };
  }, []);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {SURFACES.map((on) => (
        <div key={on} className="rounded-tile border border-border p-4" style={{ background: `var(--${on})` }}>
          <p className="mb-3 text-note text-text-2">{on}</p>
          <ul className="grid gap-1.5">
            {WORDS.map((w) => (
              <li key={w} className="flex justify-between gap-3 font-medium" style={{ color: `var(--${w})` }}>
                {w}
                <span className="num">{hex[w] === undefined || hex[on] === undefined ? "" : contrast(hex[w], hex[on]).toFixed(1)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Controls(): ReactNode {
  const id = useId();
  const [side, setSide] = useState<"long" | "short">("long");
  const [tab, setTab] = useState<"build" | "test">("build");
  const [stop, setStop] = useState(20);
  const [on, setOn] = useState(true);
  return (
    <div className="panel grid items-start gap-6 md:grid-cols-2">
      <Segmented label="Side" value={side} change={setSide} options={[{ value: "long", label: "Buy" }, { value: "short", label: "Short" }]} />
      <Switch label="Skip risky tokens" on={on} change={setOn} />
      <SliderField label="Stop" value={stop} min={5} max={50} step={1} show={(v) => `-${percent(v)}`} note="The account ends at -50%" change={setStop} />
      <label className="grid gap-1.5">
        Name
        <input type="text" className="field" defaultValue="Buy the dip" />
      </label>
      <div className="md:col-span-2">
        <Tabs label="Example steps" id={id} value={tab} change={setTab} items={[{ value: "build", label: "Build" }, { value: "test", label: "Test" }]} />
        <p role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} className="pt-3 text-text-2">
          {tab === "build" ? "The rules go here." : "The result goes here."}
        </p>
      </div>
    </div>
  );
}
