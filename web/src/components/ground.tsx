import { useEffect, useRef, type ReactNode } from "react";
import { apart, bands, GATE, parted, stops, streamAt } from "../domain/streams.js";
import { onThemeChange, token } from "../platform/theme.js";

// Draws the ground (domain/streams.ts): the logo's own strokes, a few and broad, slowly swaying.
// One is plain, the next is ruled and the next is dotted, like a print. They fade out
// towards the words (styles/alerts.css) and open around the pointer. Nothing is drawn while the page is hidden, scrolled past, or the
// person asked for less motion.

const BANDS = bands(9, 0.62);
/** Pixels between two points of a line, at most. The bends are wide, so this is smooth enough. */
const STEP = 26;
const EVERY_MS = 40;
/** A quiet ground needs no more than this, and each step up costs four times the ink. */
const SHARPEST = 1.5;
const REACH = 130;

/** A small tile that repeats: ruled lines, or dots. */
function tile(g: CanvasRenderingContext2D, ink: string, dots: boolean): CanvasPattern | string {
  const t = document.createElement("canvas");
  [t.width, t.height] = [8, 8];
  const d = t.getContext("2d");
  if (d === null) return ink;
  d.fillStyle = ink;
  d.strokeStyle = ink;
  d.lineWidth = 1.8;
  d.beginPath();
  if (dots) {
    for (const [x, y] of [[2, 2], [6, 6]] as const) {
      d.moveTo(x + 1.3, y);
      d.arc(x, y, 1.3, 0, Math.PI * 2);
    }
    d.fill();
  } else {
    for (const x of [-8, 0, 8]) {
      d.moveTo(x - 1, 9);
      d.lineTo(x + 9, -1);
    }
    d.stroke();
  }
  return g.createPattern(t, "repeat") ?? ink;
}

/** The lines run on past the right edge, so a page's own words stay the subject. The front page has its own stripes. */
export function Ground(): ReactNode {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d") ?? null;
    if (canvas === null || g === null) return undefined;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let [w, h, seen, frame, last] = [0, 0, true, 0, 0];
    let fills: readonly (CanvasPattern | string)[] = [];
    const hand = { x: 0, y: 0, near: 0, to: 0 };
    const draw = (now: number): void => {
      if (w === 0 || h === 0) return;
      const t = still.matches ? 6 : now / 1_000;
      g.clearRect(0, 0, w, h);
      const middle = h * 0.52;
      const end = w + STEP;
      const along = (x: number): number => (x / end) * GATE;
      // Scrolling the site presses the lines together, as the tests do to a strategy. The app's pages scroll inside.
      const tall = h * 0.62 * (1 - 0.6 * Math.min(1, window.scrollY / Math.max(1, h)));
      const place = (u: number, x: number): number => {
        const y = middle + streamAt(u, along(x), t) * tall;
        const near = hand.near * Math.exp(-(((x - hand.x) / REACH) ** 2)) * Math.min(1, apart(along(x)) * 1.6);
        return near < 0.01 ? y : hand.y + parted(y - hand.y, near, REACH);
      };
      const across = stops(end, w, STEP);
      BANDS.forEach(([top, foot], i) => {
        g.fillStyle = fills[i % fills.length] ?? "transparent";
        g.beginPath();
        for (const x of across) g.lineTo(x, place(top, x));
        for (const x of [...across].reverse()) g.lineTo(x, place(foot, x));
        g.closePath();
        g.fill();
      });
    };
    const step = (now: number): void => {
      frame = window.requestAnimationFrame(step);
      if (now - last < EVERY_MS) return;
      last = now;
      hand.near += (hand.to - hand.near) * 0.14;
      draw(now);
    };
    const run = (): void => {
      window.cancelAnimationFrame(frame);
      if (seen && !document.hidden && !still.matches) frame = window.requestAnimationFrame(step);
      else draw(performance.now());
    };
    const fit = (): void => {
      [w, h] = [canvas.clientWidth, canvas.clientHeight];
      const scale = Math.min(window.devicePixelRatio, SHARPEST);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      fills = [token("--stream"), tile(g, token("--stream-print"), false), tile(g, token("--stream-print"), true)];
      draw(performance.now());
    };
    const move = (e: PointerEvent): void => {
      if (e.pointerType === "touch") return;
      const b = canvas.getBoundingClientRect();
      Object.assign(hand, { x: e.clientX - b.left, y: e.clientY - b.top, to: e.clientY < b.bottom ? 1 : 0 });
    };
    const away = (): void => {
      hand.to = 0;
    };
    const size = new ResizeObserver(fit);
    size.observe(canvas);
    const view = new IntersectionObserver(([e]) => {
      seen = e?.isIntersecting === true;
      run();
    });
    view.observe(canvas);
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", away);
    document.addEventListener("visibilitychange", run);
    still.addEventListener("change", run);
    const off = onThemeChange(fit);
    return () => {
      window.cancelAnimationFrame(frame);
      size.disconnect();
      view.disconnect();
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", away);
      document.removeEventListener("visibilitychange", run);
      still.removeEventListener("change", run);
      off();
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="ground" />;
}
