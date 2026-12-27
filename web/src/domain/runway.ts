// The runway: one account drawn as a line from the floor that ends it to the target that passes
// it. Geometry only, in percent of the width, so it can be tested without a browser.

export interface RunwayInput {
  /** Where the venue ends the account. */
  readonly end: number;
  /** Where Cognis stops trading, at or above `end`. */
  readonly stop: number;
  readonly start: number;
  readonly target: number;
  readonly equity: number;
}

export interface Runway {
  readonly stop: number;
  readonly start: number;
  readonly equity: number;
  /** Equity is off the drawing, past the end or the target. */
  readonly over: "ended" | "passed" | null;
}

export function runwayOf(r: RunwayInput): Runway {
  const width = r.target - r.end;
  const at = (v: number): number => (width <= 0 ? 0 : Math.min(100, Math.max(0, ((v - r.end) / width) * 100)));
  return { stop: at(r.stop), start: at(r.start), equity: at(r.equity), over: r.equity <= r.end ? "ended" : r.equity >= r.target ? "passed" : null };
}

/** What a playbook risks beside what it aims for, as shares of the wider side; null: no target. */
export function reward(stopPct: number, takePct: number | undefined): { risk: number; gain: number | null; ratio: number | null } {
  if (takePct === undefined || stopPct <= 0) return { risk: 100, gain: null, ratio: null };
  const widest = Math.max(stopPct, takePct);
  return { risk: (stopPct / widest) * 100, gain: (takePct / widest) * 100, ratio: takePct / stopPct };
}

/** An account of one's own has no target. The server sends one far out of reach, which is never shown. */
export const hasTarget = (start: number, target: number): boolean => target < start * 10;
