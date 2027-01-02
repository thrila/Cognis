import { useState, type ReactNode } from "react";
import type { Growth, Steps } from "../api/schemas.js";
import { Facts, PageHead, Segmented } from "../components/controls.js";
import { Failure, Loading } from "../components/ui.js";
import { useGrowth } from "../hooks/queries.js";

// The numbers about growth, for staff (SPEC.md "Growth numbers"). The server gives them to nobody else.

const PERIODS = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
] as const;
type Period = (typeof PERIODS)[number]["value"];

export function GrowthPage(): ReactNode {
  const [days, setDays] = useState<Period>("30");
  const growth = useGrowth(days);
  return (
    <div className="screen">
      <PageHead title="Growth" actions={<Segmented<Period> label="Period" value={days} options={PERIODS} change={setDays} />}>
        Accounts made in this period.
      </PageHead>
      {growth.state === "loading" ? <Loading label="Loading the numbers" rows={5} /> : growth.state === "error" ? <Failure what="The numbers" error={growth.error} retry={growth.retry} /> : <Numbers data={growth.data} />}
    </div>
  );
}

const pct = (n: number, of: number): string => (of === 0 ? "0%" : `${String(Math.round((n / of) * 100))}%`);
const date = (at: number): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Numbers(props: { data: Growth }): ReactNode {
  const { funnel, sources, weeks, days } = props.data;
  const steps: readonly { name: string; count: number; of: number; note?: string }[] = [
    { name: "Signed up", count: funnel.signed_up, of: funnel.signed_up },
    { name: "Connected an agent", count: funnel.agent, of: funnel.signed_up },
    { name: "Ran a test", count: funnel.tested, of: funnel.signed_up },
    { name: "Passed validation", count: funnel.validated, of: funnel.signed_up },
    { name: "Started a paper run", count: funnel.paper, of: funnel.signed_up },
    // Accounts under 14 days old have not had week 2, so they are not counted as lost.
    { name: "Came back in week 2", count: funnel.week2, of: funnel.week2_of, ...(funnel.week2_early === 0 ? {} : { note: `${String(funnel.week2_early)} too early` }) },
  ];
  const most = Math.max(1, ...days.map((d) => d.visits));
  const total = days.reduce((sum, d) => sum + d.visits, 0);
  return (
    <>
      <Facts items={[{ label: "Visits", value: String(total) }, { label: "Signed up", value: String(funnel.signed_up) }]} />
      <ul className="card grid gap-3 p-4" aria-label="Funnel">
        {steps.map((s) => (
          <li key={s.name}>
            <p className="flex justify-between gap-3">
              <span>{s.name}</span>
              <span className="num text-text-2">
                {s.count} · {pct(s.count, s.of)}
                {s.note === undefined ? "" : ` · ${s.note}`}
              </span>
            </p>
            <div aria-hidden className="mt-1 h-2">
              <div className="h-full rounded-full bg-accent" style={{ width: pct(s.count, s.of) }} />
            </div>
          </li>
        ))}
      </ul>
      <Table caption="By source" first="Source" visits rows={sources.map((s) => ({ ...s, key: s.source, name: s.source }))} />
      <Table caption="By week of sign-up" first="Week of" rows={weeks.map((w) => ({ ...w, key: String(w.week), name: date(w.week) }))} />
      <section className="card p-4">
        <h2 className="font-medium">Visits per day</h2>
        <div role="img" aria-label={`${String(total)} visits over ${String(days.length)} days, at most ${String(most)} in a day`} className="mt-3 flex h-32 items-end gap-px">
          {days.map((d) => (
            <div key={d.day} title={`${date(d.day)}: ${String(d.visits)}`} className="min-w-0 flex-1 bg-accent" style={{ height: pct(d.visits, most) }} />
          ))}
        </div>
        <details className="mt-3">
          <summary>Numbers by day</summary>
          <ul className="num mt-2 text-note text-text-2">
            {days.map((d) => (
              <li key={d.day}>
                {date(d.day)}: {d.visits}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </>
  );
}

function Table(props: { caption: string; first: string; visits?: boolean; rows: readonly (Steps & { key: string; name: string; visits?: number })[] }): ReactNode {
  const heads = [...(props.visits === true ? ["Visits"] : []), "Signed up", "Agent", "Test", "Validated", "Paper", "Week 2"];
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[640px] text-body">
        <caption className="px-3 py-2 text-left font-medium">{props.caption}</caption>
        <thead className="border-b border-border text-small text-text-2">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">
              {props.first}
            </th>
            {heads.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 text-right font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="px-3 py-2 text-left font-normal">
                {r.name}
              </th>
              {[...(props.visits === true ? [r.visits ?? 0] : []), r.signed_up, r.agent, r.tested, r.validated, r.paper, r.week2_of === 0 ? "too early" : r.week2].map((v, i) => (
                <td key={heads[i]} className="num px-3 py-2 text-right">
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
