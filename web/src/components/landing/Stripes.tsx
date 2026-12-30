import { useEffect, useRef, useState } from 'react';
import { bendsOf, clearOf, stripePath } from '@/domain/stripes';

// The hero's stripes: the logo's strokes as a 1970s wall graphic, five colours side by side, climbing behind the
// ridges to the lime gate. They draw themselves once; after that a light runs along them now and then.

const COLOURS = [1, 2, 3, 4, 5] as const;
/** The gate's lean, as in the logo. */
const LEAN = 0.62;

export function Stripes(props: { wide: boolean }) {
  const { wide } = props;
  const box = useRef<SVGSVGElement | null>(null);
  const [{ w, words }, setRoom] = useState({ w: 0, words: { x: 0, y: 0 } });
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const title = el.parentElement?.querySelector('h1') ?? null;
    const seen = new ResizeObserver(() => {
      const [here, there] = [el.getBoundingClientRect(), title?.getBoundingClientRect()];
      setRoom({ w: el.clientWidth, words: there === undefined ? { x: 0, y: 0 } : { x: there.right - here.left, y: there.bottom - here.top } });
    });
    seen.observe(el);
    if (title !== null) seen.observe(title);
    return () => seen.disconnect();
  }, []);
  const thick = wide ? 36 : 15;
  const middle = (COLOURS.length - 1) / 2;
  const half = (thick * COLOURS.length) / 2;
  // On a wide page the first stripe passes to the right of the headline, whatever its size.
  const sweep = wide ? clearOf({ left: 560, right: 178, turn: 0, radius: 200, slope: 60 }, -half, { x: words.x + 28, y: words.y }) : { left: 462, right: 312, turn: w * 0.16, radius: 70, slope: 56 };
  const end = Math.max(bendsOf(sweep, 0)[3].x + (wide ? 40 : 8), w * 0.82);
  const lean = half * 2 * LEAN;
  const gap = wide ? 16 : 7;
  return (
    <svg ref={box} aria-hidden="true" className="stripes">
      {w === 0 ? null : (
        <>
          <defs>
            <clipPath id="stripes-end">
              <path d={`M-10 -10H${String(end + lean)}V${String(sweep.right - half)}L${String(end)} ${String(sweep.right + half)}V2000H-10Z`} />
            </clipPath>
          </defs>
          <g clipPath="url(#stripes-end)">
            {COLOURS.map((c, i) => {
              const d = stripePath(sweep, (i - middle) * thick, -10, end + lean);
              return (
                <g key={c}>
                  <path d={d} pathLength={1} className="stripe" strokeWidth={thick + 0.6} style={{ stroke: `var(--band-${String(c)})`, animationDelay: `${String(i * 90)}ms` }} />
                  <path d={d} pathLength={1} className="stripe-light" strokeWidth={thick * 0.12} style={{ animationDelay: `${String(2 + i * 1.7)}s` }} />
                </g>
              );
            })}
          </g>
          <path className="stripes-gate" d={`M${String(end + gap + lean)} ${String(sweep.right - half)}H${String(w + 10)}V${String(sweep.right + half)}H${String(end + gap)}Z`} />
        </>
      )}
    </svg>
  );
}
