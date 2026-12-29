// P&L over time (SPEC.md "Profiles and portfolio"): what a set of runs had made by each step,
// from the equity each recorded. Bigint in one currency; the caller keeps modes and currencies apart.

export interface CurveRun {
  readonly id: string;
  readonly starting: bigint;
  readonly equity: bigint;
}
export interface CurveRecord {
  readonly run: string;
  readonly at: number;
  readonly equity: bigint;
}
export interface CurvePoint {
  readonly at: number;
  readonly pnl: bigint;
}

const STEPS = 200;
const MIN_STEP_MS = 60_000;
/** How long one step is, so that a span has about 200 of them. */
export const stepFor = (spanMs: number): number => Math.max(MIN_STEP_MS, Math.ceil(spanMs / STEPS));
const second = (ms: number): number => Math.floor(ms / 1_000) * 1_000;

/**
 * One point a step, each with every run's last recorded P&L carried forward. The last point is
 * `now` with what the runs are worth in the portfolio, so the line ends on the figure above it.
 */
export function pnlCurve(runs: readonly CurveRun[], records: readonly CurveRecord[], stepMs: number, now: number): CurvePoint[] {
  if (runs.length === 0) return [];
  const starting = new Map(runs.map((r) => [r.id, r.starting]));
  const last = new Map<string, bigint>();
  const out: CurvePoint[] = [];
  let total = 0n;
  let step = -1;
  for (const r of [...records].sort((a, b) => a.at - b.at)) {
    const from = starting.get(r.run);
    if (from === undefined || r.at > now) continue;
    const pnl = r.equity - from;
    total += pnl - (last.get(r.run) ?? 0n);
    last.set(r.run, pnl);
    const at = second(r.at);
    const here = Math.floor(r.at / stepMs);
    if (here === step || out.at(-1)?.at === at) out.pop();
    step = here;
    out.push({ at, pnl: total });
  }
  const end = { at: second(now), pnl: runs.reduce((n, r) => n + r.equity - r.starting, 0n) };
  if (out.at(-1)?.at === end.at) out.pop();
  return [...out, end];
}
