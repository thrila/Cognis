// The launch film's soundtrack: composed and synthesised here, so nothing in it is borrowed.
//   node design/launch/score.mjs /tmp/cognis-score.wav
// It reads the film's own times (web/src/components/film/time.ts), so each sound lands on its picture.
// F minor, 120 beats a minute, 48 kHz stereo, mastered to -14 LUFS with peaks under -1 dBTP.
import { writeFileSync } from "node:fs";
import { CUES, LENGTH, SCENES } from "../../web/src/components/film/time.ts";

const SR = 48_000;
const N = Math.round(LENGTH * SR);
const TAU = Math.PI * 2;
const at = Object.fromEntries(SCENES.map((s) => [s.id, s.from]));
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const db = (v) => 10 ** (v / 20);
let seed = 20261227;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
const noise = () => rnd() * 2 - 1;

/* Buses: left, right and what each sends to the room and the echo. */
const bus = () => ({ l: new Float32Array(N), r: new Float32Array(N) });
const B = { drums: bus(), bass: bus(), music: bus(), fx: bus(), room: bus(), echo: bus() };
/** Plays `make(t, i)` from `t0` for `len` seconds: a value, or [left, right]. */
function play(b, t0, len, make, { gain = 1, pan = 0, room = 0, echo = 0 } = {}) {
  const from = Math.round(t0 * SR);
  const [gl, gr] = [Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * gain, Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * gain];
  const n = Math.round(len * SR);
  for (let i = 0; i < n; i += 1) {
    const k = from + i;
    const v = make(i / SR, i);
    if (k < 0 || k >= N) continue;
    // The last 4 ms fade, so nothing clicks as it ends.
    const end = Math.min(1, (n - i) / 192);
    const l = (typeof v === "number" ? v : v[0]) * gl * end;
    const r = (typeof v === "number" ? v : v[1]) * gr * end;
    b.l[k] += l; b.r[k] += r;
    if (room) { B.room.l[k] += l * room; B.room.r[k] += r * room; }
    if (echo) { B.echo.l[k] += l * echo; B.echo.r[k] += r * echo; }
  }
}
/** State-variable filter, stable while it sweeps. */
function filter() {
  let a = 0, b = 0;
  return (x, f, q = 0.7, kind = "low") => {
    const g = Math.tan((Math.PI * Math.min(f, SR * 0.45)) / SR), k = 1 / q, d = 1 / (1 + g * (g + k));
    const v1 = d * (a + g * (x - b)), v2 = b + g * v1;
    a = 2 * v1 - a; b = 2 * v2 - b;
    return kind === "low" ? v2 : kind === "band" ? v1 * k : x - k * v1 - v2;
  };
}
/** A saw without the harsh fold-back of a plain one. */
function saw(f0, phase = rnd()) {
  let p = phase;
  return (f = f0) => {
    const d = f / SR;
    p += d; if (p >= 1) p -= 1;
    let v = 2 * p - 1;
    if (p < d) { const x = p / d; v -= x + x - x * x - 1; } else if (p > 1 - d) { const x = (p - 1) / d; v -= x * x + x + x + 1; }
    return v;
  };
}
const ramp = (t, a) => Math.min(1, t / a);

/* Instruments */
const kicks = [];
function kick(t, gain = 1, soft = false) {
  if (!soft) kicks.push(t);
  let p = 0;
  play(B.drums, t, 0.42, (x) => {
    p += (TAU * (47 + 150 * Math.exp(-x * 42) + (soft ? 0 : 260 * Math.exp(-x * 240)))) / SR;
    const body = Math.sin(p) * Math.exp(-x * 7.5);
    return Math.tanh((body * (soft ? 1 : 1.7)) + (soft ? 0 : noise() * 0.16 * Math.exp(-x * 420))) * ramp(x, 0.0008);
  }, { gain: 0.86 * gain });
}
function clap(t, gain = 1) {
  const f = [filter(), filter()];
  play(B.drums, t, 0.34, (x) => {
    const e = [0, 0.011, 0.023].reduce((s, d) => s + (x >= d ? Math.exp(-(x - d) * (d === 0.023 ? 17 : 190)) : 0), 0);
    return f.map((g) => g(noise(), 1_750, 1.1, "band") * e * 0.75);
  }, { gain: 0.6 * gain, room: 0.35 });
}
function hat(t, gain = 1, open = false, pan = 0.18) {
  const f = filter();
  const tone = [4_127, 5_393, 6_781, 8_243].map((h) => h * (0.99 + rnd() * 0.02));
  play(B.drums, t, open ? 0.24 : 0.07, (x) => {
    const metal = tone.reduce((s, h) => s + Math.sign(Math.sin(TAU * h * x)), 0) * 0.12;
    return f(noise() * 0.6 + metal, 8_200, 0.8, "high") * Math.exp(-x * (open ? 17 : 75));
  }, { gain: 0.4 * gain, pan, room: 0.07 });
}
function rim(t, gain = 1, pan = -0.3) {
  play(B.drums, t, 0.08, (x) => (Math.sin(TAU * 1_720 * x) + 0.6 * Math.sin(TAU * 2_480 * x)) * Math.exp(-x * 95), { gain: 0.13 * gain, pan, room: 0.25 });
}
function tom(t, midi, gain = 1, pan = 0) {
  let p = 0;
  play(B.drums, t, 0.4, (x) => { p += (TAU * hz(midi) * (1 + 0.9 * Math.exp(-x * 30))) / SR; return Math.sin(p) * Math.exp(-x * 9); }, { gain: 0.4 * gain, pan, room: 0.2 });
}
function bass(t, midi, len, gain = 1, bright = 1, fall = 0) {
  const f = filter(), a = saw(hz(midi + 12)), b = saw(hz(midi + 12) * 1.006);
  let p = 0;
  play(B.bass, t, len + 0.06, (x) => {
    p += (TAU * hz(midi)) / SR;
    const e = ramp(x, 0.004) * Math.exp(-x * fall) * (x > len ? Math.exp(-(x - len) * 90) : 1);
    const growl = f((a() + b()) * 0.5, 150 + 1_500 * bright * Math.exp(-x * 10), 1.6);
    return Math.tanh((Math.sin(p) * 0.85 + growl * 0.72) * 1.25) * e;
  }, { gain: 0.42 * gain });
}
function pad(t, notes, len, { gain = 1, from = 500, to = 1_500, attack = 0.5 } = {}) {
  for (const m of notes) {
    const v = [0.9945, 0.998, 1.0025, 1.0065].map((d) => saw(hz(m) * d)), f = [filter(), filter()];
    play(B.music, t, len + 0.9, (x) => {
      const e = Math.sin((Math.PI / 2) * ramp(x, attack)) * (x > len ? Math.exp(-(x - len) * 5) : 1);
      const [a, b, c, d] = v.map((o) => o());
      const cut = from + (to - from) * ramp(x, len) + 120 * Math.sin(TAU * 0.33 * (t + x) + m);
      return [f[0](a + c * 0.6, cut, 0.8) * e, f[1](d + b * 0.6, cut, 0.8) * e];
    }, { gain: 0.05 * gain, room: 0.5 });
  }
}
function pluck(t, midi, { gain = 1, pan = 0, bright = 1, echo = 0.4 } = {}) {
  const f = filter(), a = saw(hz(midi)), b = saw(hz(midi) * 1.004);
  let p = 0;
  play(B.music, t, 0.5, (x) => {
    p += (TAU * hz(midi)) / SR;
    return f((a() + b()) * 0.4 + Math.sin(p) * 0.5, 320 + 6_800 * bright * Math.exp(-x * 16), 1.9) * Math.exp(-x * 9) * ramp(x, 0.002);
  }, { gain: 0.17 * gain, pan, room: 0.22, echo });
}
/** Struck glass: the notes of the mark. */
function bell(t, midi, { gain = 1, pan = 0, long = 1, b = B.music } = {}) {
  const f = hz(midi);
  play(b, t, 2.6 * long, (x) => {
    const m = Math.sin(TAU * f * 3.5 * x) * 1.7 * Math.exp(-x * 7);
    return (Math.sin(TAU * f * x + m) * Math.exp((-x * 2.6) / long) + 0.3 * Math.sin(TAU * f * 2.003 * x) * Math.exp(-x * 4.5)) * ramp(x, 0.002);
  }, { gain: 0.16 * gain, pan, room: 0.6, echo: 0.3 });
}
/** Four notes that say the name; heard first with the mark, and last. */
function motif(t, gain = 1) {
  [[0, 65, -0.3], [0.125, 72, 0.25], [0.25, 75, -0.15], [0.5, 80, 0.2]].forEach(([d, m, pan]) => { bell(t + d, m, { gain, pan, long: 1.5 }); bell(t + d, m + 12, { gain: gain * 0.25, pan: -pan }); });
}

/* Effects */
function whoosh(t, len = 0.9, dir = 1, gain = 1) {
  const f = [filter(), filter()], g = [filter(), filter()];
  play(B.fx, t - len * 0.6, len, (x) => {
    const k = x / len, e = k < 0.6 ? (k / 0.6) ** 2.6 : ((1 - k) / 0.4) ** 1.8;
    const c = 260 + 4_200 * (k < 0.6 ? k / 0.6 : 1 - (k - 0.6)) ** 2;
    const pan = dir * (k * 2 - 1) * 0.75;
    return [0, 1].map((s) => (f[s](noise(), c, 1.3, "band") + 0.3 * g[s](noise(), c * 2.4, 0.9, "band")) * e * (1 + (s === 0 ? -pan : pan)));
  }, { gain: 0.34 * gain, room: 0.18 });
}
function riser(t, len, gain = 1) {
  const f = [filter(), filter()], o = saw(110);
  play(B.fx, t, len, (x) => {
    const k = x / len;
    const s = o(174.6 * 2 ** (k * 2)) * 0.16;
    return f.map((g) => (g(noise(), 350 + 7_500 * k ** 2.2, 1.6, "band") + s * k) * k ** 2);
  }, { gain: 0.26 * gain, room: 0.3 });
}
function hit(t, gain = 1) {
  let p = 0;
  const f = [filter(), filter()];
  play(B.fx, t, 2.4, (x) => {
    p += (TAU * (34 + 62 * Math.exp(-x * 9))) / SR;
    const low = Math.tanh(Math.sin(p) * 1.8) * Math.exp(-x * 2.5);
    return f.map((g) => low * 0.62 + g(noise(), 180 + 5_200 * Math.exp(-x * 6), 0.7) * Math.exp(-x * 4.2) * 0.55);
  }, { gain: 0.62 * gain, room: 0.35 });
}
function thud(t, gain = 1) {
  let p = 0;
  play(B.fx, t, 1.3, (x) => { p += (TAU * (40 + 70 * Math.exp(-x * 24))) / SR; return Math.tanh(Math.sin(p) * 2.4 + noise() * 0.5 * Math.exp(-x * 70)) * Math.exp(-x * 4.2); }, { gain: 0.66 * gain, room: 0.4 });
}
function snap(t, gain = 1, pan = 0, pitch = 1) {
  const f = filter();
  let p = 0;
  play(B.fx, t, 0.2, (x) => { p += (TAU * 190 * pitch * (1 + 2 * Math.exp(-x * 90))) / SR; return f(noise(), 2_900 * pitch, 2.2, "band") * Math.exp(-x * 65) * 1.3 + Math.sin(p) * Math.exp(-x * 34) * 0.7; }, { gain: 0.3 * gain, pan, room: 0.3 });
}
function key(t, gain = 1) {
  const f = filter(), c = 2_300 + rnd() * 1_500;
  play(B.fx, t, 0.045, (x) => f(noise(), c, 2.4, "band") * Math.exp(-x * 130) + 0.25 * Math.sin(TAU * 320 * x) * Math.exp(-x * 110), { gain: (0.2 + rnd() * 0.07) * gain, pan: rnd() * 0.5 - 0.35, room: 0.06 });
}
function pop(t, midi, pan = 0, gain = 1) {
  let p = 0;
  play(B.fx, t, 0.3, (x) => { p += (TAU * hz(midi) * (1 + 0.7 * Math.exp(-x * 75))) / SR; return (Math.sin(p) + 0.25 * Math.sin(2 * p)) * Math.exp(-x * 17) * ramp(x, 0.002); }, { gain: 0.2 * gain, pan, room: 0.35, echo: 0.2 });
}

/* The tune: a chord a bar. */
const CHORDS = [
  { root: 29, notes: [53, 60, 63, 67, 68] }, // F minor 9
  { root: 37, notes: [53, 56, 60, 63, 65] }, // D flat major 9
  { root: 32, notes: [51, 56, 60, 63, 70] }, // A flat add 9
  { root: 39, notes: [51, 55, 58, 65, 67] }, // E flat add 9
];
const chord = (bar) => CHORDS[bar % 4];
const ARP = [0, 2, 4, 1, 3, 4, 2, 3, 0, 4, 2, 3, 1, 4, 3, 2];
const arp = (bar, gain, bright, up = 12) => ARP.forEach((n, i) => pluck(bar * 2 + i * 0.125 + (i % 2) * 0.008, chord(bar).notes[n] + up, { gain: gain * (i % 4 === 0 ? 1 : 0.72), bright: bright * (0.8 + 0.3 * Math.sin(i + bar)), pan: 0.55 * Math.sin(i * 1.9) }));
const floor = (bar, gain = 1, soft = false, skip = []) => [0, 0.5, 1, 1.5].forEach((d, i) => { if (!skip.includes(i)) kick(bar * 2 + d, gain, soft); });
const tops = (bar, gain = 1) => { for (let i = 0; i < 16; i += 1) { const t = bar * 2 + i * 0.125 + (i % 2) * 0.008; if (i % 4 === 2) hat(t, gain, true, 0.1); else hat(t, gain * [0.55, 0.32, 0, 0.42][i % 4], false, i % 2 ? 0.35 : -0.2); } };
const claps = (bar, gain = 1) => { clap(bar * 2 + 0.5, gain); clap(bar * 2 + 1.5, gain); };
const off = (bar, gain = 1, bright = 1) => [0.25, 0.75, 0.875, 1.25, 1.75].forEach((d, i) => bass(bar * 2 + d, chord(bar).root + (i === 2 ? 12 : 0), i === 1 || i === 2 ? 0.1 : 0.19, gain, bright));
const roll = (bar, gain = 1) => { for (let i = 0; i < 16; i += 1) if (i % 4 !== 0) bass(bar * 2 + i * 0.125, chord(bar).root + (i % 8 === 7 ? 12 : 0), 0.085, gain * (i % 4 === 2 ? 1 : 0.75), 0.6 + 0.5 * (i / 16)); };
const fill = (t) => [0, 0.125, 0.25, 0.3125, 0.375, 0.4375].forEach((d, i) => tom(t + d, 53 - i * 2, 0.7 + i * 0.06, -0.5 + i * 0.2));

// 0 to 4: the mark. Air, then five layers, then the lime piece and the name.
pad(0, [41, 48], 1.9, { gain: 0.9, from: 120, to: 700, attack: 1.4 });
riser(0.2, 1.8, 0.8);
CUES.logo.layers.forEach((d, i) => { snap(d, 0.75 + i * 0.07, i % 2 ? 0.55 : -0.55, 0.85 + i * 0.09); whoosh(d, 0.4, i % 2 ? -1 : 1, 0.32); });
hit(CUES.logo.last, 1); motif(CUES.logo.last, 1.1);
pad(2, CHORDS[0].notes, 1.8, { gain: 1.1, from: 1_900, to: 600, attack: 0.03 });

// 4 to 8: the agent. A heartbeat and the first line.
for (const b of [2, 3]) { floor(b, 0.62, true); arp(b, 0.62, b === 2 ? 0.35 : 0.6); pad(b * 2, chord(b).notes, 1.9, { gain: 0.7, from: 400, to: 900, attack: 0.3 }); }
const typed = 49, [t0, t1] = CUES.agent.typing;
for (let i = 0; i < typed; i += 1) if (i % 2 === 0 || rnd() > 0.45) key(at.agent + t0 + ((t1 - t0) * i) / typed + rnd() * 0.012);
snap(at.agent + CUES.agent.send, 1, 0.3, 0.8); whoosh(at.agent + CUES.agent.send + 0.25, 0.5, 1, 0.5);
CUES.agent.agents.forEach((d, i) => pop(at.agent + d, [65, 68, 72, 75, 80][i], -0.6 + i * 0.3, 1.1));

// 8 to 12: the file. Bass and tops come in, each line of code is a tick.
for (const b of [4, 5]) { floor(b, 0.95); tops(b, 0.75); off(b, 0.85, 0.5); arp(b, 0.7, 0.8); pad(b * 2, chord(b).notes, 1.9, { gain: 0.75, from: 500, to: 1_100, attack: 0.05 }); }
for (let i = 0; i < 13; i += 1) { key(at.code + CUES.code.first + i * CUES.code.every, 1.5); }
riser(10, 2, 0.85); fill(11.5);

// 12 to 18: the map. Everything, then nothing: "So none would trade."
hit(12, 0.8);
for (const b of [6, 7]) { floor(b); tops(b); claps(b); off(b, 1, 1); arp(b, 0.95, 1.05); pad(b * 2, chord(b).notes, 1.9, { from: 900, to: 1_900, attack: 0.02 }); }
for (let i = 0; i < 28; i += 1) { const k = i / 27; pop(at.map + CUES.map.count[0] + (CUES.map.count[1] - CUES.map.count[0]) * k, 77 + Math.round(k * 5) * 2.4, 0.5 * Math.sin(i), 0.2); }
CUES.map.said.slice(0, 2).forEach((d) => snap(at.map + d, 0.9, -0.1, 0.75));
thud(at.map + CUES.map.said[2], 1);
pad(16, [41, 53, 56, 60], 1.7, { gain: 0.9, from: 700, to: 250, attack: 0.02 });
riser(16.5, 1.5, 1);
[17, 17.25, 17.5, 17.625, 17.75, 17.8125, 17.875, 17.9375].forEach((t, i) => clap(t, 0.35 + i * 0.07));

// 18 to 28: markets and venues. The full groove, with a high line over it.
hit(18, 0.95);
for (const b of [9, 10, 11, 12, 13]) {
  floor(b, 1, false, b === 13 ? [3] : []); tops(b, 1.05); claps(b, 1); off(b, 1, 1.15); arp(b, 1, 1.2);
  pad(b * 2, chord(b).notes, 1.9, { gain: 1.1, from: 1_000, to: 2_400, attack: 0.02 });
  [[0.375, 4, 24], [0.875, 3, 24], [1.375, 4, 24], [1.625, 2, 24]].forEach(([d, n, up], i) => pluck(b * 2 + d, chord(b).notes[n] + up, { gain: 0.62, bright: 1.3, pan: i % 2 ? 0.4 : -0.4, echo: 0.75 }));
  [0.1875, 0.6875, 1.1875, 1.4375].forEach((d) => rim(b * 2 + d));
}
for (let i = 0; i < 24; i += 1) pop(at.markets + CUES.markets.wall + 0.1 + i * 0.045, [77, 80, 84, 87, 89, 92][i % 6], -0.8 + (i / 23) * 1.6, 0.26);
CUES.venues.live.forEach((d, i) => { thud(at.venues + d, 0.6); bell(at.venues + d, i === 0 ? 72 : 77, { gain: 1.1, pan: i ? 0.45 : -0.45, b: B.fx }); });
CUES.venues.names.forEach((d, i) => { snap(at.venues + d, 0.85, -0.3 + i * 0.35, 1); pop(at.venues + d, 68 + i * 4, -0.3 + i * 0.35, 0.7); });
fill(27.5);

// 28 to 34: the order. The bass rolls; each step climbs a note, and the fill rings.
hit(28, 0.85);
for (const b of [14, 15, 16]) {
  floor(b, 1.02); tops(b, 1.1); claps(b, b === 14 ? 0.6 : 1); roll(b, 1); arp(b, 0.7, 0.9, 0);
  pad(b * 2, chord(b).notes, 0.22, { gain: 1.3, from: 2_200, to: 1_600, attack: 0.005 });
  pad(b * 2 + 0.75, chord(b).notes, 0.16, { gain: 1.1, from: 2_000, to: 1_500, attack: 0.005 });
  [0.1875, 0.4375, 0.9375, 1.4375, 1.6875].forEach((d) => rim(b * 2 + d, 1.1, 0.35));
}
CUES.trade.steps.forEach((d, i) => { snap(at.trade + d, 0.95, 0.4, 0.9 + i * 0.07); pop(at.trade + d, [65, 68, 72, 77, 75, 80][i], 0.4, 1.15); });
bell(at.trade + CUES.trade.steps[3], 84, { gain: 1.3, pan: 0.2, b: B.fx });
bell(at.trade + CUES.trade.steps[5], 89, { gain: 0.8, pan: 0.45, b: B.fx });

// 34 to 38: the limit. The floor drops away, the line falls, and everything stops with it.
for (const d of [34, 34.5, 35, 35.5]) kick(d, 0.9);
for (let i = 0; i < 16; i += 1) hat(34 + i * 0.125, 0.35 + 0.03 * i, false, i % 2 ? 0.5 : -0.5);
{ const o = [saw(174.6), saw(175.7)], f = filter(); play(B.music, 34, 2, (x) => f((o[0](174.6 * 2 ** (-x * 0.75)) + o[1](175.9 * 2 ** (-x * 0.75))) * 0.5, 1_900 - 700 * x, 2) * ramp(x, 0.1), { gain: 0.2, room: 0.3 }); }
bass(34, 29, 1.9, 0.8, 0.3);
thud(at.limits + CUES.limits.stopped, 1.25); bell(at.limits + CUES.limits.stopped, 53, { gain: 1.3, long: 1.4, b: B.fx });
kick(37, 0.55, true); kick(37.25, 0.4, true);
pad(36.5, [41, 53, 60], 1.4, { gain: 0.6, from: 250, to: 800, attack: 0.9 });

// 38 to 42: paper first. Half time, and warm.
for (const b of [19, 20]) {
  kick(b * 2, 0.9); kick(b * 2 + 1.25, 0.6); clap(b * 2 + 1, 0.85);
  for (let i = 0; i < 8; i += 1) hat(b * 2 + i * 0.25 + 0.125, 0.4, false, i % 2 ? 0.4 : -0.4);
  bass(b * 2, chord(b + 2).root, 1.1, 0.8, 0.35); bass(b * 2 + 1.25, chord(b + 2).root, 0.5, 0.7, 0.35);
  pad(b * 2, chord(b + 2).notes, 1.95, { gain: 1.35, from: 700, to: 2_000, attack: 0.08 });
  [0.5, 0.75, 1.5, 1.75].forEach((d, i) => bell(b * 2 + d, chord(b + 2).notes[[4, 3, 4, 2][i]] + 12, { gain: 0.45, pan: i % 2 ? 0.5 : -0.5 }));
}
CUES.paper.screens.forEach((d, i) => whoosh(at.paper + d + 0.1, 0.5, i % 2 ? -1 : 1, 0.4));
snap(at.paper + CUES.paper.phone + 0.1, 0.8, -0.1, 0.8);

// 42 to the end: the mark again, and room for it to ring.
riser(41, 2, 1.05);
[42, 42.25, 42.5, 42.75].forEach((t, i) => snap(t, 0.6 + i * 0.1, i % 2 ? 0.5 : -0.5, 0.9 + i * 0.1));
hit(at.end + CUES.end.last, 1.15); kick(at.end + CUES.end.last, 0.9); motif(at.end + CUES.end.last, 1.25);
bass(43, 29, 3.6, 0.95, 0.2, 1.3);
pad(43, [53, 56, 60, 63, 67], 2.4, { gain: 1.3, from: 2_600, to: 500, attack: 0.02 });
bell(at.end + CUES.end.url, 84, { gain: 0.5, pan: 0.3 });

// The camera's moves, one before each cut, from the side it comes from.
SCENES.slice(1).forEach((s) => whoosh(s.from, s.move[0] === 0 ? 0.8 : 1, s.move[0] === 0 ? 0.3 : -Math.sign(s.move[0]), s.move[0] === 0 ? 0.75 : 1.15));

/* The echo: dotted eighths, side to side, darker each time. */
{
  const d = Math.round(0.375 * SR), f = [filter(), filter()], h = [filter(), filter()], { l, r } = B.echo, x = new Float32Array(N), y = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    const back = i >= d ? [y[i - d], x[i - d]] : [0, 0];
    x[i] = h[0](f[0](l[i] + r[i] * 0.3 + back[0] * 0.46, 3_400), 320, 0.7, "high");
    y[i] = h[1](f[1](r[i] * 0.3 + back[1] * 0.46, 3_400), 320, 0.7, "high");
    B.music.l[i] += x[i] * 0.55; B.music.r[i] += y[i] * 0.55; B.room.l[i] += x[i] * 0.16; B.room.r[i] += y[i] * 0.16;
  }
}
/* The room: eight delays feeding each other, about two seconds long, with the lows kept out. */
const wet = bus();
{
  const size = [1_427, 1_699, 1_993, 2_333, 2_671, 3_011, 3_359, 3_709], line = size.map((s) => new Float32Array(s)), low = size.map(() => 0), hp = [filter(), filter()], pre = Math.round(0.018 * SR);
  for (let i = 0; i < N; i += 1) {
    const a = hp[0](i >= pre ? B.room.l[i - pre] : 0, 240, 0.7, "high"), b = hp[1](i >= pre ? B.room.r[i - pre] : 0, 240, 0.7, "high");
    const o = line.map((q, k) => q[i % size[k]]);
    const sum = o.reduce((s, v) => s + v, 0) / 4;
    for (let k = 0; k < 8; k += 1) { low[k] += 0.42 * (o[k] - sum - low[k]); line[k][i % size[k]] = low[k] * 10 ** ((-3 * size[k]) / SR / 1.9) + (k % 2 ? a : b) * 0.35; }
    wet.l[i] = o[0] + o[2] - o[4] + o[6]; wet.r[i] = o[1] + o[3] - o[5] + o[7];
  }
}

/* The mix. The kick makes room for itself; the effects push the music down a little. */
const duck = new Float32Array(N).fill(1);
for (const t of kicks) for (let i = 0, k = Math.round(t * SR); i < SR * 0.34 && k + i < N; i += 1) { if (k + i >= 0) duck[k + i] = Math.min(duck[k + i], 1 - 0.72 * (1 - Math.min(1, i / (SR * 0.3))) ** 1.6 * Math.min(1, i / 60)); }
const L = new Float64Array(N), R = new Float64Array(N);
const LEVEL = { drums: db(-4.5), bass: db(-3.5), music: db(4.5), fx: db(0), room: db(2) };
{
  let push = 0;
  const cut = [filter(), filter(), filter(), filter()], mono = filter();
  for (let i = 0; i < N; i += 1) {
    const loud = Math.max(Math.abs(B.fx.l[i]), Math.abs(B.fx.r[i]));
    push += (loud - push) * (loud > push ? 0.004 : 0.00012);
    const give = duck[i] * (1 - Math.min(0.3, push * 0.55));
    const bs = mono((B.bass.l[i] + B.bass.r[i]) * 0.5, 5_000) * LEVEL.bass * (0.25 + 0.75 * duck[i]);
    // Nothing under 130 Hz but the kick, the bass and the hits.
    const ml = cut[0](B.music.l[i], 130, 0.7, "high"), mr = cut[1](B.music.r[i], 130, 0.7, "high");
    L[i] = B.drums.l[i] * LEVEL.drums + bs + ml * LEVEL.music * give + B.fx.l[i] * LEVEL.fx + wet.l[i] * LEVEL.room * (0.45 + 0.55 * duck[i]);
    R[i] = B.drums.r[i] * LEVEL.drums + bs + mr * LEVEL.music * give + B.fx.r[i] * LEVEL.fx + wet.r[i] * LEVEL.room * (0.45 + 0.55 * duck[i]);
    L[i] = cut[2](L[i], 28, 0.7, "high"); R[i] = cut[3](R[i], 28, 0.7, "high");
  }
}
/* Air: the top lifted 5 dB above about 3 kHz, the very bottom eased. */
for (const X of [L, R]) { const f = filter(), g = filter(); for (let i = 0; i < N; i += 1) X[i] += 0.8 * f(X[i], 3_200, 0.6, "high") - 0.16 * g(X[i], 58, 0.6); }
/* Master: a slow gentle squeeze, a little warmth, loudness, then a limiter that looks ahead. */
{
  let env = 0;
  for (let i = 0; i < N; i += 1) {
    const p = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    env += (p - env) * (p > env ? 0.0018 : 0.00011);
    const over = env > 0.32 ? (0.32 / env) ** 0.4 : 1;
    L[i] = Math.tanh(L[i] * over * 1.15) / 1.15; R[i] = Math.tanh(R[i] * over * 1.15) / 1.15;
  }
}
/** Loudness as streaming sites measure it (ITU-R BS.1770, gated). */
function lufs() {
  const run = (x) => {
    const y = new Float64Array(N);
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0, c1 = 0, c2 = 0, d1 = 0, d2 = 0;
    for (let i = 0; i < N; i += 1) {
      const u = 1.53512485958697 * x[i] - 2.69169618940638 * a1 + 1.19839281085285 * a2 + 1.69065929318241 * b1 - 0.73248077421585 * b2;
      a2 = a1; a1 = x[i]; b2 = b1; b1 = u;
      const v = u - 2 * c1 + c2 + 1.99004745483398 * d1 - 0.99007225036621 * d2;
      c2 = c1; c1 = u; d2 = d1; d1 = v; y[i] = v * v;
    }
    return y;
  };
  const [p, q] = [run(L), run(R)], block = [];
  for (let s = 0; s + SR * 0.4 <= N; s += SR * 0.1) { let e = 0; for (let i = s; i < s + SR * 0.4; i += 1) e += p[i] + q[i]; block.push(e / (SR * 0.4)); }
  const of = (e) => -0.691 + 10 * Math.log10(e), mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const some = block.filter((e) => of(e) > -70), gate = of(mean(some)) - 10;
  return of(mean(some.filter((e) => of(e) > gate)));
}
function limit(ceiling) {
  const ahead = 240, need = new Float64Array(N);
  for (let i = 0; i < N; i += 1) { const p = Math.max(Math.abs(L[i]), Math.abs(R[i])); need[i] = p > ceiling ? ceiling / p : 1; }
  const least = new Float64Array(N), q = []; let head = 0;
  for (let i = N - 1; i >= 0; i -= 1) { while (q.length > head && need[q[q.length - 1]] >= need[i]) q.pop(); q.push(i); while (q[head] > i + ahead) head += 1; least[i] = need[q[head]]; }
  let g = 1;
  for (let i = 0; i < N; i += 1) { g = least[i] < g ? g + (least[i] - g) * 0.03 : g + (least[i] - g) * 0.0002; const k = Math.min(g, need[i]); L[i] *= k; R[i] *= k; }
}
/** The highest point between samples too, at four times the rate. */
function truePeak() {
  let top = 0;
  const T = 12, taps = [1, 2, 3].map((f) => Array.from({ length: 2 * T }, (_, k) => { const x = k - T + 1 - f / 4; return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / T)); }));
  for (const X of [L, R]) for (let i = T; i < N - T; i += 1) { const v = Math.abs(X[i]); if (v > top) top = v; if (v > 0.6) for (const h of taps) { let s = 0; for (let k = 0; k < 2 * T; k += 1) s += h[k] * X[i + k - T + 1]; if (Math.abs(s) > top) top = Math.abs(s); } }
  return 20 * Math.log10(top);
}
for (let pass = 0; pass < 3; pass += 1) { const g = db(-14 - lufs()); for (let i = 0; i < N; i += 1) { L[i] *= g; R[i] *= g; } limit(db(-1.6)); }
for (let i = 0; i < N; i += 1) { const fade = Math.min(1, (N - i) / (SR * 0.9)) ** 1.5; L[i] *= fade; R[i] *= fade; }
console.log(`loudness ${lufs().toFixed(1)} LUFS, true peak ${truePeak().toFixed(1)} dBTP, ${LENGTH} s`);

const out = Buffer.alloc(44 + N * 6);
out.write("RIFF", 0); out.writeUInt32LE(36 + N * 6, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(SR, 24); out.writeUInt32LE(SR * 6, 28); out.writeUInt16LE(6, 32); out.writeUInt16LE(24, 34); out.write("data", 36); out.writeUInt32LE(N * 6, 40);
for (let i = 0; i < N; i += 1) { out.writeIntLE(Math.round(Math.max(-1, Math.min(1, L[i])) * 8_388_607), 44 + i * 6, 3); out.writeIntLE(Math.round(Math.max(-1, Math.min(1, R[i])) * 8_388_607), 47 + i * 6, 3); }
writeFileSync(process.argv[2] ?? "cognis-score.wav", out);
if (process.argv[3] !== undefined) for (const [name, b] of Object.entries({ ...B, wet })) { let e = 0, p = 0; for (let i = 0; i < N; i += 1) { e += b.l[i] ** 2 + b.r[i] ** 2; p = Math.max(p, Math.abs(b.l[i]), Math.abs(b.r[i])); } console.log(name.padEnd(6), "rms", (10 * Math.log10(e / N / 2)).toFixed(1), "peak", (20 * Math.log10(p)).toFixed(1)); }
