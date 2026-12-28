import type { ReactNode } from "react";
import type { Comparison } from "../api/schemas.js";
import { EVENTS, showField, sketchOf, type Draft, type DraftEvent } from "../domain/market-scenario.js";
import { money } from "./backtest.js";
import { SliderField } from "./controls.js";
import { Signed } from "./ui.js";

// Scenarios drawn: a small outline of what happens, the controls of one event, and strategies
// against scenarios as a grid.

/** The outline of a scenario, small enough for a card. An illustration, not prices. */
export function ScenarioSketch(props: { draft: Draft | null }): ReactNode {
  const { line, broken } = sketchOf(props.draft);
  const [low, high] = [Math.min(...line, 0.92), Math.max(...line, 1.08)];
  const x = (i: number): number => (i / (line.length - 1)) * 200;
  const y = (v: number): number => 60 - ((v - low) / (high - low)) * 52;
  return (
    <svg viewBox="0 0 200 64" className="block h-16 w-full" preserveAspectRatio="none" aria-hidden>
      {broken.map(([from, to], i) => (
        <rect key={i} x={x(from)} width={x(to) - x(from)} y={0} height={64} fill="var(--zone)" />
      ))}
      <polyline points={line.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke="var(--accent-line)" strokeWidth={1.8} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function EventFields(props: { event: DraftEvent; change: (e: DraftEvent) => void }): ReactNode {
  const { event: e, change } = props;
  const after = "after_first_trade" in e.when;
  return (
    <div className="grid gap-4">
      {EVENTS[e.type].fields.map((f) => (
        <SliderField key={f.name} label={f.label} min={f.min} max={f.max} step={f.step} value={e.numbers[f.name] ?? f.value} show={(v) => showField(f, v)} change={(v) => change({ ...e, numbers: { ...e.numbers, [f.name]: v } })} />
      ))}
      <div className="flex flex-wrap gap-2" role="group" aria-label="When it happens">
        <button type="button" className="chip" aria-pressed={after} onClick={() => change({ ...e, when: { after_first_trade: 2 } })}>
          While a trade is open
        </button>
        <button type="button" className="chip" aria-pressed={!after} onClick={() => change({ ...e, when: { at_pct: 40 } })}>
          At a set time
        </button>
      </div>
      {"after_first_trade" in e.when ? (
        <SliderField label="After the first trade opens" min={0} max={50} step={1} value={e.when.after_first_trade} show={(v) => `${String(v)} bar${v === 1 ? "" : "s"}`} change={(v) => change({ ...e, when: { after_first_trade: v } })} />
      ) : (
        <SliderField label="How far through" min={0} max={100} step={1} value={e.when.at_pct} show={(v) => `${String(v)}%`} change={(v) => change({ ...e, when: { at_pct: v } })} />
      )}
    </div>
  );
}

/** Every strategy against every scenario. Whether it held up is said in words, not by colour alone. */
export function ComparisonGrid(props: { data: Comparison }): ReactNode {
  const { scenarios, rows } = props.data;
  return (
    <div className="overflow-x-auto">
      <table className="grid-compare">
        <caption className="sr-only">Profit of each strategy in each scenario, and whether it stayed inside its limits.</caption>
        <thead>
          <tr>
            <th scope="col">Strategy</th>
            {scenarios.map((s, i) => (
              <th key={i} scope="col">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <th scope="row">{r.name}</th>
              {r.cells.map((c, k) => (
                <td key={k} data-held={c.held_up ? "yes" : "no"} title={c.why}>
                  <Signed value={c.net_pnl} text={money(c.net_pnl)} />
                  <span className="block text-note text-text-2">
                    {c.held_up ? (c.trades === 0 ? "No trades" : "Held up") : "Broke its limits"}, {(c.worst_drawdown_bps / 100).toFixed(1)}% down at worst
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
