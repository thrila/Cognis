// How close a run is to the line that stops it. Pure.

export interface Room {
  /** Dollars until Cognis stops the run, never below zero. */
  readonly left: number;
  readonly percent: number;
  readonly line: "day" | "whole";
}
/** Which of the two lines is nearer, and how much of the way to it is left. */
export function roomLeft(r: { readonly equity: number; readonly daily: number; readonly dayStart: number; readonly whole: number; readonly start: number }): Room {
  const day = r.equity - r.daily;
  const all = r.equity - r.whole;
  const line = day < all ? "day" : "whole";
  const left = Math.max(0, Math.min(day, all));
  const from = line === "day" ? r.dayStart - r.daily : r.start - r.whole;
  return { left, line, percent: from <= 0 ? 0 : Math.min(100, (left / from) * 100) };
}
