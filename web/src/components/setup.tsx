import type { ReactNode } from "react";
import type { SetupRead } from "../api/schemas.js";
import { countWords } from "../domain/day-levels.js";
import { barTime, pctText, priceText } from "../domain/prices.js";
import { cx } from "./ui.js";

// What circled bars turned into: which levels stood near them, and, once one is picked, the rule in
// words with every time it was true. Used on a market's page and by the card in agent chat.

export function LevelChoice(props: { read: SetupRead; chosen: string | null; choose?: ((level: string) => void) | undefined }): ReactNode {
  const { read } = props;
  const unclear = read.marks.flatMap((m) => (m.unclear === undefined ? [] : [m.unclear]));
  if (unclear.length > 0) return <p className="text-warn">{unclear.join(". ")}.</p>;
  if (read.levels.length === 0) return <p>No line fits {read.marks.length === 1 ? "that bar" : "those bars"} that way. Try the other, or ask your agent: it can test any line.</p>;
  return (
    <ul className="setup-levels" aria-label="Lines near the circled bars">
      {read.levels.map((l) => {
        const said = (
          <>
            <b className="font-medium">{l.name.slice(0, 1).toUpperCase() + l.name.slice(1)}</b>
            <span className="text-text-2 num">
              {read.marks.length === 1 ? "" : `${String(l.marks)} of ${String(read.marks.length)} bars, `}
              {l.distance.toFixed(2)} {l.unit} away
            </span>
          </>
        );
        return (
          <li key={l.level}>
            {props.choose === undefined ? (
              <span className="setup-level" data-on={l.level === props.chosen}>
                {said}
              </span>
            ) : (
              <button type="button" className="setup-level" aria-pressed={l.level === props.chosen} onClick={() => props.choose?.(l.level)}>
                {said}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const MOST_ROWS = 400;

/** The rule, and every time it was true: never one without the other (MN-DL-5). */
export function RuleView(props: { read: SetupRead; children?: ReactNode }): ReactNode {
  const { rule, every_time: e, seen_days: seen } = props.read;
  if (rule === undefined || e === undefined) return null;
  const other = e.outside_marked_days;
  const rows = e.rows.slice(0, MOST_ROWS);
  return (
    <div className="grid gap-5">
      <p className="text-lead">{rule}</p>
      <div>
        <h3 className="display text-sum leading-7">
          {countWords(e)}
          {e.times === 0 ? null : <span className={cx("ml-3 num", e.added_up_pct >= 0 ? "text-gain" : "text-loss")}>{pctText(e.added_up_pct)}</span>}
        </h3>
        <p className="mt-1 text-text-2">
          Simulated, {String(e.times)} times, every percent added up after fees.
          {seen === undefined || seen.length === 0 || other.times === e.times ? "" : ` Without ${seen.length === 1 ? "the day" : "the days"} you circled: ${countWords(other).toLowerCase()}, ${pctText(other.added_up_pct)}.`}
        </p>
      </div>
      {rows.length === 0 ? null : (
        <div className="setup-times" role="region" aria-label="Every time it happened" tabIndex={0}>
          <table className="num">
            <thead>
              <tr>
                <th scope="col">When, your time</th>
                <th scope="col">In</th>
                <th scope="col">Out</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([time, entry, exit, pct]) => (
                <tr key={time}>
                  <td>{barTime(time)}</td>
                  <td>{priceText(entry)}</td>
                  <td>{exit === null ? "Still open" : priceText(exit)}</td>
                  <td className={pct === null ? "" : pct > 0 ? "text-gain" : "text-loss"}>{pct === null ? "" : pctText(pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {e.rows.length > rows.length ? <p className="text-note text-text-2">The first {String(MOST_ROWS)} are listed. All are counted.</p> : null}
      {props.children}
    </div>
  );
}
