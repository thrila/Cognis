import { useEffect, useRef, useState } from 'react';
import { LOOP_RUNS } from '@/data/loop-runs';
import { Texture } from './Texture';

// The hero's picture: a market surface made of about sixty thousand points, with the twelve real
// strategies of data/loop-runs.ts running across it. Eleven break up on the way; one gets through.
// Every position is worked out on the graphics chip, so the script only sends a few numbers per
// frame. It stops when off screen, draws less on a slow machine, stands still with reduced motion,
// and falls back to the dot texture where WebGL is missing.

const VERTEX = `
precision highp float;
attribute vec4 a;   // across 0-1, depth 0-1, noise 0-1, kind: 0 surface, 1 stopped, 2 through
attribute float h;  // a strategy's own rise and fall
uniform float time, intro, away, aspect, unit, near;
uniform vec2 hand;
uniform vec3 ring;  // where the last click was, and seconds since
varying vec4 ink;

float surface(vec2 p) {
  float w = sin(p.x * 1.1 + time * .34 + sin(p.y * 1.2 - time * .21) * 1.5) * .26;
  w += sin(p.y * 2.3 - time * .52 + p.x * .7) * .15;
  w += sin((p.x * .8 + p.y * 1.3) * 3.4 + time * .85) * .055;
  float spine = p.x - 1.7 - 1.3 * sin(p.y * .75 + time * .13);
  float second = p.x + 3.1 - .8 * sin(p.y * 1.1 - time * .17);
  return w + 1.25 * exp(-spine * spine * .95) + .55 * exp(-second * second * 1.3);
}

void main() {
  float strand = step(.5, a.w);
  float through = step(1.5, a.w);
  float z = 6.8 * pow(a.y, 1.55);
  float c = .955, s = .296;
  float half_width = (z + 1.9) * aspect / 1.35 * 1.12 + .3;
  vec2 ground = vec2((a.x * 2. - 1.) * half_width, z);
  float up = surface(ground);
  float y = up + strand * (.1 + h);
  float height = up;

  // Stopped strategies come apart past the tests.
  float broken = strand * (1. - through) * smoothstep(.56, .84, a.x);
  y += broken * (a.z * 1.5 + .2 * sin(time * 1.4 + a.z * 40.));
  ground.x += broken * (a.z - .5) * .9;

  // Points fall into place on load, and lift off as the page scrolls.
  float here = smoothstep(a.z * .55, a.z * .55 + .45, intro);
  y += (1. - here) * (1.2 + a.z * 3.2);
  y += away * away * (.4 + a.z * 3.4);
  ground.x += away * (a.z - .5) * 2.6;

  vec3 p = vec3(ground.x, y - 1.62, z + 1.6);
  p = vec3(p.x, p.y * c + p.z * s, p.z * c - p.y * s);
  vec2 at = vec2(p.x / aspect, p.y) * 1.35 / p.z;

  // The pointer opens the surface; a click sends a shock through it.
  vec2 gap = (at - hand) * vec2(aspect, 1.);
  float d = length(gap);
  float press = near * exp(-d * d * 11.);
  at += normalize(gap + .0001) / vec2(aspect, 1.) * press * .085;
  vec2 far = (at - ring.xy) * vec2(aspect, 1.);
  float r = length(far) - ring.z * 1.15;
  float shock = exp(-r * r * 60.) * exp(-ring.z * 1.7);
  at += normalize(far + .0001) / vec2(aspect, 1.) * shock * .12;

  gl_Position = vec4(at, 0., 1.);

  float lift = smoothstep(.12, 1.25, height);
  float runner = fract(time * .055 + a.z * .0 + a.y * 3.7);
  float tail = fract(runner - a.x);
  float comet = exp(-tail * 9.);
  float depth = 1. - smoothstep(.55, 1., a.y) * .82;
  vec3 lime = vec3(.682, .949, .267);
  vec3 grey = vec3(.62, .66, .62);
  vec3 color = mix(grey, lime, clamp(lift * .95 + press + shock, 0., 1.));
  float light = (.3 + lift * .95) * depth;
  color = mix(color, mix(vec3(.93), lime, through), strand);
  light = mix(light, mix(.32 + comet * .9, .9 + comet * .6, through) * (1. - broken * .85), strand);
  light += press * .5 + shock * .9;
  light *= here * (1. - away * .75);
  float size = mix(1.3 + lift * 2.3, mix(1.8 + comet * 2.6, 3.6 + comet * 5.5, through), strand);
  gl_PointSize = clamp(unit * size * (3.3 / p.z) * (1. + press * 1.2 + shock * 2.), 1., 26. * unit);
  ink = vec4(color * light, light);
}`;

const FRAGMENT = `
precision mediump float;
varying vec4 ink;
void main() {
  float d = length(gl_PointCoord - .5);
  float core = smoothstep(.3, .14, d);
  float halo = smoothstep(.5, 0., d);
  gl_FragColor = ink * (core + halo * halo * .55);
}`;

const FIELDS = 5;
const STEPS = 620;
/** Evenly spread numbers in 0 to 1: the same picture every time, without a random source. */
const noise = (i: number): number => {
  const v = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
  return v - Math.floor(v);
};

/** Strategies first, then the surface in shuffled order, so drawing fewer thins it evenly. */
function points(columns: number, rows: number): { data: Float32Array<ArrayBuffer>; strands: number; surface: number } {
  const surface = columns * rows;
  const strands = LOOP_RUNS.length * STEPS;
  const data = new Float32Array((strands + surface) * FIELDS);
  let at = 0;
  LOOP_RUNS.forEach((run, lane) => {
    const most = Math.max(...LOOP_RUNS.flatMap((r) => r.curve.map(Math.abs)));
    for (let i = 0; i < STEPS; i += 1) {
      const u = i / (STEPS - 1);
      const k = Math.min(1, u / 0.7) * (run.curve.length - 1);
      const low = run.curve[Math.floor(k)] ?? 0;
      const high = run.curve[Math.ceil(k)] ?? low;
      const value = (low + (high - low) * (k - Math.floor(k))) / most;
      data.set([u, 0.1 + (((lane * 5) % LOOP_RUNS.length) / LOOP_RUNS.length) * 0.62, noise(at), run.passed ? 2 : 1, value * 0.42], at * FIELDS);
      at += 1;
    }
  });
  const stride = 7919; // Prime and larger than either side, so every cell is visited once.
  for (let i = 0; i < surface; i += 1) {
    const cell = (i * stride) % surface;
    data.set([(cell % columns) / (columns - 1), Math.floor(cell / columns) / (rows - 1), noise(cell), 0, 0], at * FIELDS);
    at += 1;
  }
  return { data, strands, surface };
}

function program(gl: WebGLRenderingContext): WebGLProgram | null {
  const p = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (shader === null) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(p, shader);
  }
  gl.linkProgram(p);
  return gl.getProgramParameter(p, gl.LINK_STATUS) === true ? p : null;
}

/** Runs the scene until the returned function is called; null when this browser cannot. */
function run(canvas: HTMLCanvasElement, lost: () => void): (() => void) | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (gl === null) return null;
  const built = program(gl);
  if (built === null) return null;
  const small = window.innerWidth < 760;
  const { data, strands, surface } = points(small ? 190 : 430, small ? 110 : 140);
  gl.useProgram(built);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const wide = FIELDS * 4;
  for (const [name, count, offset] of [
    ['a', 4, 0],
    ['h', 1, 16],
  ] as const) {
    const where = gl.getAttribLocation(built, name);
    gl.enableVertexAttribArray(where);
    gl.vertexAttribPointer(where, count, gl.FLOAT, false, wide, offset);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  const uniform = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(built, name);
  const u = { time: uniform('time'), intro: uniform('intro'), away: uniform('away'), aspect: uniform('aspect'), unit: uniform('unit'), near: uniform('near'), hand: uniform('hand'), ring: uniform('ring') };

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const hand = { x: 0.4, y: -0.1, toX: 0.4, toY: -0.1, near: 0, toNear: 0 };
  const ring = { x: 0, y: 0, at: -10 };
  let scale = Math.min(window.devicePixelRatio, small ? 2 : 1.5);
  let share = 1;
  let clock = 0;
  let last = 0;
  let slow = 0;
  let frame = 0;
  let seen = true;

  const fit = (): void => {
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
  };
  const draw = (): void => {
    const calm = still.matches;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(u.time, calm ? 14 : clock + 8);
    gl.uniform1f(u.intro, calm ? 1 : Math.min(1, clock / 2.4));
    gl.uniform1f(u.away, calm ? 0 : Math.min(1, Math.max(0, window.scrollY / (canvas.clientHeight * 0.95))));
    gl.uniform1f(u.aspect, canvas.width / canvas.height);
    gl.uniform1f(u.unit, scale);
    gl.uniform1f(u.near, calm ? 0 : hand.near);
    gl.uniform2f(u.hand, hand.x, hand.y);
    gl.uniform3f(u.ring, ring.x, ring.y, clock - ring.at);
    gl.drawArrays(gl.POINTS, 0, strands + Math.floor(surface * share));
  };
  const step = (now: number): void => {
    const passed = last === 0 ? 16 : now - last;
    last = now;
    // A long gap is a hidden tab or a stall, not motion to catch up on.
    clock += Math.min(passed, 50) / 1000;
    // Thirty more slow frames than quick ones: first fewer pixels, then fewer points.
    slow = Math.max(0, slow + (passed > 24 && passed < 200 ? 1 : -1));
    if (slow > 30 && (scale > 1 || share > 0.4)) {
      slow = 0;
      if (scale > 1) {
        scale = 1;
        fit();
      } else share *= 0.7;
    }
    const ease = 1 - Math.exp(-passed / 110);
    hand.x += (hand.toX - hand.x) * ease;
    hand.y += (hand.toY - hand.y) * ease;
    hand.near += (hand.toNear - hand.near) * ease;
    draw();
    frame = window.requestAnimationFrame(step);
  };
  const start = (): void => {
    window.cancelAnimationFrame(frame);
    last = 0;
    if (still.matches || !seen) draw();
    else frame = window.requestAnimationFrame(step);
  };

  const place = (e: PointerEvent): { x: number; y: number; inside: boolean } => {
    const b = canvas.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * 2 - 1, y: 1 - ((e.clientY - b.top) / b.height) * 2, inside: e.clientY >= b.top && e.clientY <= b.bottom };
  };
  const move = (e: PointerEvent): void => {
    const p = place(e);
    hand.toX = p.x;
    hand.toY = p.y;
    hand.toNear = p.inside && e.pointerType !== 'touch' ? 1 : 0;
  };
  const press = (e: PointerEvent): void => {
    const p = place(e);
    if (p.inside) Object.assign(ring, { x: p.x, y: p.y, at: clock });
  };
  const gone = (e: Event): void => {
    e.preventDefault();
    lost();
  };
  const size = new ResizeObserver(() => {
    fit();
    draw();
  });
  const view = new IntersectionObserver(([entry]) => {
    seen = entry?.isIntersecting === true;
    if (seen) start();
    else window.cancelAnimationFrame(frame);
  });
  size.observe(canvas);
  view.observe(canvas);
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerdown', press, { passive: true });
  still.addEventListener('change', start);
  canvas.addEventListener('webglcontextlost', gone);
  fit();
  return () => {
    window.cancelAnimationFrame(frame);
    size.disconnect();
    view.disconnect();
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerdown', press);
    still.removeEventListener('change', start);
    canvas.removeEventListener('webglcontextlost', gone);
  };
}

export function Scene(props: { className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (ref.current === null) return undefined;
    const stop = run(ref.current, () => setFailed(true));
    if (stop === null) setFailed(true);
    return stop ?? undefined;
  }, [failed]);
  if (failed) return <Texture seed={6} cell={7} className={`${props.className ?? ''} text-accent/30`} />;
  return <canvas ref={ref} aria-hidden="true" className={`pointer-events-none absolute ${props.className ?? ''}`} />;
}
