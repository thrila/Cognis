import { MARK_BOX, MARK_GATE, MARK_INK } from '../brand/mark';

// Cognis's texture: the logo itself, far larger than the panel it is in and cut off by it. It takes the panel's
// text colour; the gate is a little stronger than the rest.

export function Texture(props: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox={MARK_BOX} fill="currentColor" className={`texture pointer-events-none absolute ${props.className ?? ''}`}>
      <path d={MARK_INK} />
      <path d={MARK_GATE} className="texture-gate" />
    </svg>
  );
}
