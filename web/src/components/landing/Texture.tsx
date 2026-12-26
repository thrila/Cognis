import { useEffect, useRef } from 'react';

// Cognis's texture: a field of dots whose sizes follow ridges, like the contour of a price
// surface. It is drawn once per size, then only ever moved by CSS, so scrolling stays cheap.

const TAU = Math.PI * 2;

/** 0 to 1: how much ink sits at this point. Bent stripes, thinned toward one side. */
function ink(x: number, y: number, seed: number): number {
  const bend = Math.sin(x * 1.7 + seed) * 0.35 + Math.sin(y * 2.3 + x * 0.9 + seed * 2) * 0.28;
  const ridge = 0.5 + 0.5 * Math.sin((x * 1.1 + y * 1.6 + bend) * 7);
  const light = 0.5 + 0.5 * Math.sin(x * 1.9 - y * 1.2 + seed * 3 + bend);
  return ridge ** 2 * light ** 1.6;
}

export function Texture(props: { cell?: number; seed?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const cell = props.cell ?? 7;
  const seed = props.seed ?? 1;
  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) return undefined;
    const draw = (): void => {
      const { clientWidth: w, clientHeight: h } = canvas;
      const g = canvas.getContext('2d');
      if (g === null || w === 0 || h === 0) return;
      const scale = Math.min(window.devicePixelRatio, 2);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      g.scale(scale, scale);
      g.fillStyle = getComputedStyle(canvas).color;
      g.beginPath();
      for (let y = cell / 2; y < h; y += cell) {
        for (let x = cell / 2; x < w; x += cell) {
          const r = ink(x / 700, y / 700, seed) * cell * 0.46;
          if (r < 0.35) continue;
          g.moveTo(x + r, y);
          g.arc(x, y, r, 0, TAU);
        }
      }
      g.fill();
    };
    const size = new ResizeObserver(draw);
    size.observe(canvas);
    return () => size.disconnect();
  }, [cell, seed]);
  return <canvas ref={ref} aria-hidden="true" className={`pointer-events-none absolute ${props.className ?? ''}`} />;
}
