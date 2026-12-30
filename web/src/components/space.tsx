import type { ReactNode } from "react";
import { valuesText, type Version } from "../domain/optimise.js";
import { within } from "../domain/results.js";
import { shown } from "../domain/strategy-file.js";
import { money } from "./backtest.js";

/** Every version against each variable it was tried with: across is the value, up is what it made. */
export function SpaceView(props: { versions: readonly Version[]; axes: readonly { readonly name: string; readonly label: string }[] }): ReactNode {
  const { versions, axes } = props;
  if (versions.length < 3) return null;
  const made = versions.map((v) => Number(v.net_pnl));
  const [low, high] = [Math.min(0, ...made), Math.max(0, ...made)];
  const up = (v: number): number => within(v, low, high) * 100;
  return (
    <div>
      <div className="space-maps">
        {axes.map((a, k) => {
          const xs = versions.map((v) => v.values[k] ?? 0);
          const [from, to] = [Math.min(...xs), Math.max(...xs)];
          return (
            <figure key={a.name}>
              <figcaption className="font-medium">{a.label}</figcaption>
              <div className="space-plot" role="img" aria-label={`${a.label} from ${shown(from)} to ${shown(to)} against what each of ${String(versions.length)} versions made`}>
                <span className="space-zero" style={{ bottom: `${String(up(0))}%` }} />
                {versions.map((v, i) => (
                  <i key={v.n} title={`${valuesText(axes, v.values)}: ${money(v.net_pnl)}`} data-noise={v.noise.length > 0 ? "" : undefined} style={{ left: `${String(within(xs[i] ?? 0, from, to) * 100)}%`, bottom: `${String(up(made[i] ?? 0))}%` }} />
                ))}
              </div>
              <div className="flex justify-between text-small text-text-2 num">
                <span>{shown(from)}</span>
                <span>{shown(to)}</span>
              </div>
            </figure>
          );
        })}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-5 text-note text-text-2">
        <span>Higher made more. The line is break-even.</span>
        <span className="space-key">
          <i /> Not noise
        </span>
        <span className="space-key">
          <i data-noise="" /> Looks like noise
        </span>
      </p>
    </div>
  );
}
