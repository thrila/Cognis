// The film's clock. Every frame is worked out from the second it shows and nothing else, so it can
// be scrubbed, paused and recorded, and always looks the same. The soundtrack
// (design/launch/score.mjs) reads the same times, so what is heard lands on what is seen.

/** 120 beats a minute: a beat is 15 frames, and every scene starts on a bar. */
export const BEAT = 0.5;
export const LENGTH = 47;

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
  readonly id: "logo" | "agent" | "code" | "map" | "markets" | "venues" | "trade" | "limits" | "paper" | "end";
  readonly from: number;
  readonly to: number;
  /** Where the camera comes from: right, down and near, in pixels. The scene before leaves the other way. */
  readonly move: readonly [number, number, number];
}
export const SCENES: readonly Scene[] = [
  { id: "logo", from: 0, to: 4, move: [0, 0, 0] },
  { id: "agent", from: 4, to: 8, move: [0, 0, -900] },
  { id: "code", from: 8, to: 12, move: [1900, 0, 0] },
  { id: "map", from: 12, to: 18, move: [0, 1000, -300] },
  { id: "markets", from: 18, to: 22, move: [0, 0, -1100] },
  { id: "venues", from: 22, to: 28, move: [-1900, 0, 0] },
  { id: "trade", from: 28, to: 34, move: [0, -1000, 0] },
  { id: "limits", from: 34, to: 38, move: [1900, 0, 0] },
  { id: "paper", from: 38, to: 42, move: [0, 1000, -300] },
  { id: "end", from: 42, to: LENGTH, move: [0, 0, -1100] },
];
/** How long two scenes share the screen, on each side of a cut. */
export const SHARED = 0.25;
export const showing = (t: number): Scene[] => SCENES.filter((s) => t >= s.from - SHARED && t < s.to + (s.id === "end" ? 1 : SHARED));

/** What happens inside each scene, in seconds from its start. */
export const CUES = {
  logo: { layers: [0.5, 0.75, 1, 1.25, 1.5], last: 2 },
  agent: { typing: [0.5, 1.9], send: 2, agents: [2.25, 2.5, 2.75, 3, 3.25] },
  code: { first: 0.25, every: 0.125 },
  map: { count: [0.25, 2], said: [2, 3, 4] },
  markets: { wall: 0.1, networks: 2 },
  venues: { live: [0.5, 1], soon: 3, names: [3, 3.5, 4] },
  trade: { bars: [0.2, 1.8], steps: [2, 2.5, 3, 3.5, 4, 4.5] },
  limits: { line: [0.25, 2], stopped: 2 },
  paper: { screens: [0, 0.25, 0.5], phone: 1 },
  end: { last: 1, url: 2 },
} as const;

/** How hard the beat is felt, 1 on it and gone before the next; nothing where the music rests. */
export const pulse = (t: number): number => ((t >= 12 && t < 16) || (t >= 18 && t < 34) ? (1 - (t % BEAT) / BEAT) ** 3 : 0);
