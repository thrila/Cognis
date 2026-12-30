import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { spread, weeks, type Column } from "../domain/results.js";

// Every day of a test on a calendar: a column a week, a row a weekday. Lime made money and striped red lost it,
// stronger the more it was. Good and bad weeks stand out as patches, which a row of bars hides.

const DAYS = ["Mon", "", "Wed", "", "Fri", "", "Sun"] as const;
/** The least a day that moved is coloured, so a small one is still seen. */
const LEAST = 0.34;

export function DayGrid(props: { title: string; days: readonly Column[]; value: (v: number) => string; name: (at: number) => string; rest: string }): ReactNode {
  const { days } = props;
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  const all = useMemo(() => weeks(days), [days]);
  const { best, worst } = spread(days);
  const most = Math.max(best, -worst);
  const picked = days.find((d) => d.at === at);
  const said = picked === undefined ? props.rest : `${props.name(picked.at)}: ${picked.value === 0 ? "nothing" : props.value(picked.value)}`;
  const key = (e: KeyboardEvent): void => {
    const by = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (by === undefined) return;
    e.preventDefault();
    const now = days.findIndex((d) => d.at === at);
    setAt(days[now < 0 ? days.length - 1 : Math.min(days.length - 1, Math.max(0, now + by))]?.at ?? null);
  };
  return (
    <figure className="bar-plot" aria-labelledby={id}>
      <figcaption>
        <span id={id} className="bar-plot-title">
          {props.title}
        </span>
        <span className="num text-text-2" aria-live="polite">
          {said}
        </span>
      </figcaption>
      <div className="day-grid" role="img" tabIndex={0} aria-label={`${props.title}. ${said}. Arrow keys read each day.`} onKeyDown={key} onBlur={() => setAt(null)} onPointerLeave={() => setAt(null)} style={{ gridTemplateColumns: `34px repeat(${String(all.length)}, minmax(0, 1fr))` }}>
        {DAYS.map((d, i) => (
          <span key={i} style={{ gridRow: i + 1, gridColumn: 1 }}>
            {d}
          </span>
        ))}
        {all.map((week, w) =>
          week.map((d, i) =>
            d === null ? null : (
              <i
                key={d.at}
                data-way={d.value > 0 ? "up" : d.value < 0 ? "down" : undefined}
                data-on={d.at === at ? "" : undefined}
                style={{ gridRow: i + 1, gridColumn: w + 2, opacity: d.value === 0 || most === 0 ? 1 : LEAST + (Math.abs(d.value) / most) * (1 - LEAST), animationDelay: `${String(w * 18)}ms` }}
                onPointerEnter={() => setAt(d.at)}
              />
            ),
          ),
        )}
      </div>
      <p aria-hidden="true" className="day-ends num">
        <span>{props.name(days[0]?.at ?? 0)}</span>
        <span>{props.name(days.at(-1)?.at ?? 0)}</span>
      </p>
    </figure>
  );
}
