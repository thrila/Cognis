// A soft light under the pointer on cards and tiles (.lit in styles/base.css). One listener for the whole page:
// it only writes where the pointer is on the card it is over, and CSS does the rest.

const LIT = ".card, .glass-card, .tile, .by-market";

export function spotlight(): void {
  if (!window.matchMedia("(hover: hover)").matches) return;
  let [frame, last]: [number, PointerEvent | null] = [0, null];
  const paint = (): void => {
    frame = 0;
    const card = last?.target instanceof Element ? last.target.closest<HTMLElement>(LIT) : null;
    if (last === null || card === null) return;
    const b = card.getBoundingClientRect();
    card.style.setProperty("--px", `${String(Math.round(last.clientX - b.left))}px`);
    card.style.setProperty("--py", `${String(Math.round(last.clientY - b.top))}px`);
  };
  window.addEventListener(
    "pointermove",
    (e) => {
      last = e;
      if (frame === 0) frame = window.requestAnimationFrame(paint);
    },
    { passive: true },
  );
}
