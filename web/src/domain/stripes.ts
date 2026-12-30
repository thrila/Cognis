// The front page's stripes, in the shape of the logo's strokes: level, up a slope, level again, to the gate. Every
// stripe is the same line moved sideways, so the gaps between them stay the same through both bends.

export interface Sweep {
  /** Height of the middle line at the left and at the right, in pixels from the top. */
  readonly left: number;
  readonly right: number;
  /** Where the first bend starts. */
  readonly turn: number;
  /** Bend radius of the middle line. Larger than any `off`. */
  readonly radius: number;
  /** The slope, in degrees above level. */
  readonly slope: number;
}
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Where the stripe `off` pixels under the middle line starts and ends each bend. */
export function bendsOf(s: Sweep, off: number): readonly [Point, Point, Point, Point] {
  const a = (s.slope * Math.PI) / 180;
  const [sin, cos] = [Math.sin(a), Math.cos(a)];
  const straight = Math.max(0, (s.left - s.right - 2 * s.radius * (1 - cos)) / sin);
  const first = { x: s.turn, y: s.left - s.radius };
  const second = { x: first.x + 2 * s.radius * sin + straight * cos, y: first.y + 2 * s.radius * cos - straight * sin };
  const [out, back] = [s.radius + off, s.radius - off];
  return [
    { x: first.x, y: first.y + out },
    { x: first.x + out * sin, y: first.y + out * cos },
    { x: second.x - back * sin, y: second.y - back * cos },
    { x: second.x, y: second.y - back },
  ];
}

/** The same sweep, moved sideways so that the straight part of stripe `off` passes through `at`. */
export function clearOf(s: Sweep, off: number, at: Point): Sweep {
  const [, up] = bendsOf(s, off);
  return { ...s, turn: s.turn + at.x - up.x - (up.y - at.y) / Math.tan((s.slope * Math.PI) / 180) };
}

const n = (v: number): string => v.toFixed(1);
/** The stripe as an SVG path, from `from` to `to`. */
export function stripePath(s: Sweep, off: number, from: number, to: number): string {
  const [a, b, c, d] = bendsOf(s, off);
  const [out, back] = [n(s.radius + off), n(s.radius - off)];
  return `M${n(from)} ${n(a.y)}H${n(a.x)}A${out} ${out} 0 0 0 ${n(b.x)} ${n(b.y)}L${n(c.x)} ${n(c.y)}A${back} ${back} 0 0 1 ${n(d.x)} ${n(d.y)}H${n(to)}`;
}
