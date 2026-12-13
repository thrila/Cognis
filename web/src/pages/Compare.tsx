import { useMemo, type ReactNode } from "react";
import { Columns, Trophy } from "lucide-react";
import type { Run } from "../api/schemas.js";
import { TimeChart, type Line } from "../components/charts.js";
import { Link } from "../components/shell.js";
import { Empty, Failure, Loading, ShockChip, Signed, cx } from "../components/ui.js";
import { formatMicro, signedMicro, signedPct } from "../domain/format.js";
import { bestIndex, numberOf, parseCompare, type Better } from "../domain/runs.js";
import { equitySummary } from "../domain/summaries.js";
import { useNames, useRun, type Names } from "../hooks/queries.js";

// Compare (docs/ui-spec.md "Compare"): up to four runs, one colour each. Equity curves
// overlaid, a metric table with the best value per row marked (by a trophy and the word
// "best", never by colour alone), and how each run met each shock.

const SERIES = ["--series-1", "--series-2", "--series-3", "--series-4"] as const;
const SWATCH = ["bg-series-1", "bg-series-2", "bg-series-3", "bg-series-4"] as const;

interface Row {
  label: string;
  /** null: neither direction is better, so no value is marked. */
  better: Better | null;
  value: (r: Run) => string | null;
  show: (r: Run) => ReactNode;
}

const ROWS: readonly Row[] = [
  { label: "Net PnL", better: "higher", value: (r) => (r.report === null ? null : String(Number(r.report.net_pnl.micro) / 1e6)), show: (r) => (r.report === null ? "—" : <Signed value={r.report.net_pnl.micro} text={`${signedMicro(r.report.net_pnl.micro)} USDC`} />) },
  { label: "Net PnL %", better: "higher", value: (r) => r.report?.net_pnl_pct ?? null, show: (r) => (r.report === null ? "—" : <Signed value={r.report.net_pnl_pct} text={signedPct(r.report.net_pnl_pct)} />) },
  { label: "Max drawdown", better: "lower", value: (r) => r.report?.max_drawdown_pct ?? null, show: (r) => (r.report === null ? "—" : r.report.max_drawdown_pct) },
  { label: "Stress score", better: "higher", value: (r) => (r.report === null ? null : String(r.report.stress_score)), show: (r) => (r.report === null ? "—" : String(r.report.stress_score)) },
  { label: "Time in market", better: null, value: () => null, show: (r) => (r.report === null ? "—" : r.report.time_in_market_pct) },
  { label: "Trades", better: null, value: () => null, show: (r) => (r.report === null ? "—" : String(r.report.trades)) },
  { label: "Win rate", better: "higher", value: (r) => r.report?.win_rate_pct ?? null, show: (r) => (r.report === null ? "—" : r.report.win_rate_pct) },
  {
    label: "Fees and slippage",
    better: "lower",
    value: (r) => (r.report?.fees === undefined ? null : String((Number(r.report.fees.network.micro) + Number(r.report.fees.pool.micro) + Number(r.report.fees.slippage.micro)) / 1e6)),
    show: (r) => (r.report?.fees === undefined ? "—" : `${formatMicro(String(BigInt(r.report.fees.network.micro) + BigInt(r.report.fees.pool.micro) + BigInt(r.report.fees.slippage.micro)))} USDC`),
  },
];

export function ComparePage(props: { search: string }): ReactNode {
  const ids = parseCompare(props.search);
  const a = useRun(ids[0] ?? null);
  const b = useRun(ids[1] ?? null);
  const c = useRun(ids[2] ?? null);
  const d = useRun(ids[3] ?? null);
  const all = [a, b, c, d].slice(0, ids.length);
  const names = useNames();

  if (ids.length < 2)
    return (
      <div className="p-4">
        <Empty icon={Columns} title="Pick two to four runs to compare.">
          Tick them on the{" "}
          <Link to="/app/runs" className="text-accent-text hover:underline">
            Runs
          </Link>{" "}
          page, then choose Compare.
        </Empty>
      </div>
    );
  for (const r of all) if (r.state === "error") return <Failure what="A run to compare" error={r.error} retry={r.retry} />;
  const runs: Run[] = all.flatMap((r) => (r.state === "ready" ? [r.data] : []));
  if (runs.length < all.length) return <Loading label="Loading the runs" rows={6} />;
  return <Loaded runs={runs} names={names} />;
}

const nameOf = (r: Run, i: number, names: Names): string => `${String(i + 1)}. ${names.scenario(r.scenario)}`;

function Loaded(props: { runs: readonly Run[]; names: Names }): ReactNode {
  const { runs, names } = props;
  // Names arrive after the runs (the scenario list loads on its own); redraw only when one changes.
  const labels = runs.map((r, i) => nameOf(r, i, names)).join("\n");
  const lines: Line[] = useMemo(
    () => runs.map((r, i) => ({ name: labels.split("\n")[i] ?? r.id, color: SERIES[i] ?? "--series-1", points: (r.report?.equity_curve ?? []).map((p) => ({ tick: p.tick, value: p.equity_usdc })) })),
    [runs, labels],
  );
  const summary = lines.map((l) => equitySummary(l.name, l.points, [])).join(" ");
  const kinds = [...new Set(runs.flatMap((r) => (r.report?.shocks ?? []).map((s) => s.kind)))];
  const tapes = [...new Set(runs.map((r) => r.tape))];

  return (
    <div className="space-y-4 p-3 pb-16">
      <header>
        <h1 className="text-[20px] font-semibold leading-[26px]">Compare {runs.length} runs</h1>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]" aria-label="Runs being compared">
          {runs.map((r, i) => (
            <li key={r.id} className="flex items-center gap-1.5">
              <span aria-hidden className={cx("inline-block size-2.5 rounded-full", SWATCH[i])} />
              <Link to={`/app/runs/${r.id}`} className="font-medium text-accent-text hover:underline">
                {nameOf(r, i, names)}
              </Link>
              <span className="text-text-2">
                {names.strategy(r.strategy)} · {names.tape(r.tape)}
              </span>
            </li>
          ))}
        </ul>
        {tapes.length > 1 ? <p className="mt-2 text-warn">These runs used different tapes, so their markets differ. Compare with care.</p> : null}
      </header>

      <TimeChart title="Equity" source={`Data by Coingecko API, recorded on ${tapes.join(", ")}. Simulated.`} summary={summary} lines={lines} height={240} format={(v) => `${v.toFixed(2)}`} tableLabel="Equity in USDC per tick, one column per run" />

      <section aria-labelledby="metrics-h" className="overflow-x-auto card">
        <h2 id="metrics-h" className="px-3 pt-2 text-[13px] font-semibold">
          Metrics
        </h2>
        <table className="w-full min-w-[520px] text-[14px]">
          <caption className="sr-only">Each metric per run. The best value in each row is marked best.</caption>
          <thead className="border-b border-border text-[12px] text-text-2">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Metric
              </th>
              {runs.map((r, i) => (
                <th key={r.id} scope="col" className="px-3 py-2 text-right font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden className={cx("inline-block size-2 rounded-full", SWATCH[i])} />
                    {nameOf(r, i, names)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => {
              const best = row.better === null ? null : bestIndex(
                runs.map((r) => {
                  const v = row.value(r);
                  return v === null ? null : numberOf(v);
                }),
                row.better,
              );
              return (
                <tr key={row.label} className="h-8 border-b border-border last:border-b-0">
                  <th scope="row" className="px-3 text-left font-medium">
                    {row.label}
                    {row.better === null ? null : <span className="sr-only">, {row.better} is better</span>}
                  </th>
                  {runs.map((r, i) => (
                    <td key={r.id} className={cx("px-3 text-right num", best === i && "bg-accent/8 font-semibold")}>
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {best === i ? (
                          <>
                            <Trophy aria-hidden size={14} strokeWidth={1.75} className="text-accent-text" />
                            <span className="sr-only">best: </span>
                          </>
                        ) : null}
                        {row.show(r)}
                      </span>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="shocks-h" className="overflow-x-auto card">
        <h2 id="shocks-h" className="px-3 pt-2 text-[13px] font-semibold">
          Shock reactions
        </h2>
        {kinds.length === 0 ? (
          <p className="px-3 py-3 text-text-2">No shocks in these runs.</p>
        ) : (
          <table className="w-full min-w-[520px] text-[14px]">
            <caption className="sr-only">For each shock, whether each run was exposed, how fast it got out and what it lost.</caption>
            <thead className="border-b border-border text-[12px] text-text-2">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Shock
                </th>
                {runs.map((r, i) => (
                  <th key={r.id} scope="col" className="px-3 py-2 text-right font-medium">
                    {nameOf(r, i, names)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {kinds.map((k) => (
                <tr key={k} className="h-8 border-b border-border last:border-b-0">
                  <th scope="row" className="px-3 text-left font-normal">
                    <ShockChip kind={k} />
                  </th>
                  {runs.map((r) => {
                    const hits = (r.report?.shocks ?? []).filter((s) => s.kind === k);
                    if (hits.length === 0)
                      return (
                        <td key={r.id} className="px-3 text-right text-text-2">
                          Not in this run
                        </td>
                      );
                    const exposed = hits.filter((s) => s.exposed);
                    const loss = hits.reduce((sum, s) => sum + BigInt(s.loss.micro), 0n);
                    return (
                      <td key={r.id} className="px-3 text-right num">
                        {exposed.length === 0 ? "Not exposed" : `Exposed ${String(exposed.length)} of ${String(hits.length)}, lost ${formatMicro(String(loss))} USDC`}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
