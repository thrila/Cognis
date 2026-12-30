import { useEffect, useRef, type ReactNode } from "react";
import { asciiRow } from "../domain/ascii.js";
import { onThemeChange, token } from "../platform/theme.js";

// Draws the ground (domain/ascii.ts). It refreshes the way an old terminal did, every eighth row at
// a time, so no tick costs more than a few lines of text. Nothing is drawn while the page is hidden,
// scrolled past, or the person asked for less motion.

const SIZE = 13;
const LEADING = 17;
const EVERY_MS = 125;
const APART = 8;
/** A dim ground needs no more than this, and each step up costs four times the ink. */
const SHARPEST = 1.5;

export function AsciiGround(props: { className?: string }): ReactNode {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d") ?? null;
    if (canvas === null || g === null) return undefined;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let [cols, rows, seen, timer, dim, lit] = [0, 0, true, 0, "", ""];
    let turn = 0;
    const row = (y: number): void => {
      const { dim: a, lit: b } = asciiRow(cols, y, performance.now() / 1_000);
      g.clearRect(0, y * LEADING, canvas.clientWidth, LEADING);
      for (const [ink, text] of [[dim, a], [lit, b]] as const) {
        if (text.trim() === "") continue;
        g.fillStyle = ink;
        g.fillText(text, 0, y * LEADING);
      }
    };
    const draw = (): void => {
      turn = (turn + 3) % APART;
      for (let y = turn; y < rows; y += APART) row(y);
    };
    const fit = (): void => {
      const { clientWidth: w, clientHeight: h } = canvas;
      const scale = Math.min(window.devicePixelRatio, SHARPEST);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.font = `${String(SIZE)}px ${token("--font-mono") || "monospace"}`;
      g.textBaseline = "top";
      // Any spacing at all keeps the face from joining "==" into one sign.
      g.letterSpacing = "0.1px";
      cols = Math.ceil(w / Math.max(1, g.measureText("0").width));
      rows = Math.ceil(h / LEADING);
      [dim, lit] = [token("--ascii"), token("--ascii-lit")];
      for (let y = 0; y < rows; y += 1) row(y);
    };
    const run = (): void => {
      window.clearInterval(timer);
      timer = seen && !document.hidden && !still.matches ? window.setInterval(draw, EVERY_MS) : 0;
    };
    const size = new ResizeObserver(fit);
    size.observe(canvas);
    const view = new IntersectionObserver(([e]) => {
      seen = e?.isIntersecting === true;
      run();
    });
    view.observe(canvas);
    document.addEventListener("visibilitychange", run);
    still.addEventListener("change", run);
    const off = onThemeChange(fit);
    // Measured again once the typewriter face is here: until then its width is another face's.
    void document.fonts.ready.then(fit);
    return () => {
      window.clearInterval(timer);
      size.disconnect();
      view.disconnect();
      document.removeEventListener("visibilitychange", run);
      still.removeEventListener("change", run);
      off();
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className={`ascii ${props.className ?? ""}`} />;
}
