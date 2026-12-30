// The ground behind every screen, in the shape of the logo: lines that start apart, are pressed together, and
// reach one gate. Pure: the same place and moment always give the same line.

/** Where the gate stands, from the left edge (0) to the right (1). */
export const GATE = 0.8;
/** How far apart the lines still are at the gate, as a part of how far apart they start. */
export const PRESSED = 0.07;

const ease = (x: number): number => x * x * (3 - 2 * x);
/** How far apart the lines are here: 1 at the left edge, PRESSED from the gate on. */
export const apart = (x: number): number => 1 - (1 - PRESSED) * ease(Math.min(1, Math.max(0, x / GATE)));

/** How much a line sways. Below 1 / STEEP, so that no line ever crosses the next. */
const SWAY = 0.1;
const STEEP = 2.4;
/** The height of line `u` (-1 the first, 1 the last) at `x`, `t` seconds in. About -1.1 to 1.1. */
export const streamAt = (u: number, x: number, t: number): number => apart(x) * (u + SWAY * Math.sin(u * STEEP + x * 5 - t * 0.35) * (1 - x * 0.5));

/** How far a line `gap` pixels from the pointer is moved away from it. It never passes a line further out. */
export const parted = (gap: number, near: number, reach: number): number => gap + Math.sign(gap) * near * reach * 0.3 * Math.exp(-((gap / reach) ** 2));

/** The places to join a line through, from 0 to `end`, both included: `wide` / 48 pixels apart, `most` at most and
    never less than 1, so there is always an end to them however small the page is. */
export function stops(end: number, wide: number, most: number): number[] {
  if (!(end > 0)) return [];
  const every = Math.max(1, Math.min(most, wide / 48));
  const n = Math.ceil(end / every);
  return Array.from({ length: n + 1 }, (_, i) => Math.min(end, i * every));
}

/** The `n` broad bands of the ground, each as its first and last line, evenly laid from -1 to 1. `full` is the part of
    its room a band fills, so there is always a gap to the next. */
export function bands(n: number, full: number): readonly (readonly [number, number])[] {
  const room = 2 / n;
  return Array.from({ length: n }, (_, i) => {
    const middle = -1 + room * (i + 0.5);
    return [middle - (room * full) / 2, middle + (room * full) / 2];
  });
}
