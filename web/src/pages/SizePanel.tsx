import type { ReactNode } from "react";
import type { TradeSizing } from "../api/schemas.js";
import { useSetSize } from "../hooks/actions.js";
import { Facts, Problem } from "../components/controls.js";
import { Button } from "../components/ui.js";

// What a trade risks now beside what the record supports (SPEC.md "Sizing shown live, by Kelly"). Full
// Kelly is a figure to compare with and never a button (MN-KS-3).

export const share = (bps: number): string => `${(bps / 100).toFixed(2)}%`;
const both = (p: { bps: number; usd: string }): ReactNode => (
  <>
    {share(p.bps)} <span className="text-text-2">${p.usd}</span>
  </>
);
const count = (n: number): string => `${String(n)} trade${n === 1 ? "" : "s"}`;

export function TradeSize(props: { run: string; sizing: TradeSizing; live: boolean; refresh: () => void }): ReactNode {
  const { sizing: s } = props;
  const set = useSetSize(props.refresh);
  const up = s.use.bps > s.now.bps;
  return (
    <section aria-labelledby="size-h" className="panel">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="size-h" className="section-h !mb-0">
          Size per trade
        </h2>
        {props.live && s.use.bps !== s.now.bps ? (
          <Button kind="secondary" busy={set.busy} onClick={() => void set.run(props.run, s.use.bps)}>
            {up ? "Raise" : "Lower"} to {share(s.use.bps)}
          </Button>
        ) : null}
      </div>
      <Facts
        items={[
          { label: "Risks now", value: both(s.now) },
          { label: "Record supports", value: s.supports === null ? "Not yet" : both(s.supports), ...(s.supports !== null && s.supports.bps === s.limit.bps ? { hint: "Held at your limit" } : {}) },
          { label: "Full Kelly, never used", value: s.full_kelly === null ? "None" : <span className="text-text-2">{both(s.full_kelly)}</span> },
          { label: "Rests on", value: count(s.test_trades + s.run_trades), hint: `${String(s.test_trades)} from tests, ${String(s.run_trades)} from this run` },
        ]}
      />
      {s.say === null ? null : <p className="mt-4 text-warn">{s.say}</p>}
      <details className="mt-4">
        <summary className="cursor-pointer text-text-2">What this rests on</summary>
        <p className="mt-2 max-w-2xl text-text-2">{s.note}</p>
      </details>
      <Problem error={set.error} />
    </section>
  );
}
