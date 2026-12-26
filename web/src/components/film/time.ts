// The film's clock. Every frame is worked out from the second it shows and nothing else, so it can
// be scrubbed, paused and recorded, and always looks the same.

export const LENGTH = 33.4;

const held = (v: number): number => Math.min(1, Math.max(0, v));
/** 0 before `from`, 1 after `to`. */
export const along = (t: number, from: number, to: number): number => (to <= from ? (t >= to ? 1 : 0) : held((t - from) / (to - from)));
/** Arrives fast and settles. */
export const out = (t: number, from: number, to: number): number => 1 - (1 - along(t, from, to)) ** 4;
/** Leaves slowly and arrives slowly. */
export const both = (t: number, from: number, to: number): number => {
  const x = along(t, from, to);
  return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
};
export const mix = (a: number, b: number, x: number): number => a + (b - a) * x;

export interface Scene {
  readonly id: "logo" | "agent" | "code" | "map" | "markets" | "limits" | "paper" | "end";
  readonly from: number;
  readonly to: number;
}
export const SCENES: readonly Scene[] = [
  { id: "logo", from: 0, to: 3.6 },
  { id: "agent", from: 3.6, to: 8.6 },
  { id: "code", from: 8.6, to: 12.6 },
  { id: "map", from: 12.6, to: 18 },
  { id: "markets", from: 18, to: 21.8 },
  { id: "limits", from: 21.8, to: 26 },
  { id: "paper", from: 26, to: 29.8 },
  { id: "end", from: 29.8, to: LENGTH },
];
/** How long two scenes share the screen. */
export const SHARED = 0.45;
export const showing = (t: number): Scene[] => SCENES.filter((s) => t >= s.from - SHARED && t < s.to + (s.id === "end" ? 1 : SHARED));
