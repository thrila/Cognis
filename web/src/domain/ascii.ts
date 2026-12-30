// The ground behind every screen: a price surface seen from above, its contour lines written in
// characters and drifting. Pure: the same size and moment always give the same frame.

/** Light to heavy ink. */
export const RAMP = " .:-=+*#%@";
/** How high the surface is here, about -1 to 1. A character is about twice as tall as it is wide. */
function height(x: number, y: number, t: number): number {
  const bend = Math.sin(y * 0.09 + t * 0.21) * 1.7;
  return (Math.sin(x * 0.045 + bend + t * 0.13) + Math.sin(x * 0.021 - y * 0.12 + t * 0.09) + Math.sin((x + y * 2) * 0.03 - t * 0.17)) / 3;
}

const CONTOURS = 9;
/** Above this a place is on a crest, drawn in the accent instead. */
const LIT = 0.55;
/** One row, `cols` wide. `t` is in seconds. */
export function asciiRow(cols: number, y: number, t: number): { readonly dim: string; readonly lit: string } {
  let [dim, lit] = ["", ""];
  for (let x = 0; x < cols; x += 1) {
    const h = height(x, y, t);
    // Heaviest on a contour, nothing half way to the next one.
    const line = Math.abs(Math.cos(h * CONTOURS)) ** 3;
    const ink = line * (0.45 + 0.55 * ((h + 1) / 2));
    const c = RAMP.charAt(Math.min(RAMP.length - 1, Math.floor(ink * RAMP.length)));
    const high = h > LIT;
    dim += high ? " " : c;
    lit += high ? c : " ";
  }
  return { dim, lit };
}
