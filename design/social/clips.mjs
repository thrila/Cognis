// Records the three clips for X (clips.html) with one headless Chrome, and puts the launch film's music under them.
//   nice -n 19 node design/social/clips.mjs [pivot edge degen]
// Needs Google Chrome and macOS. Nothing is installed. Output: design/social/video/<clip>.mp4, 1080x1080, 30 fps.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const launch = join(here, "../launch");
/** Which parts of the score each clip uses, in seconds. Cuts in the picture land on cuts in the music. */
const SCORE = { pivot: [[0, 12], [42, 47]], edge: [[12, 22], [42, 47]], degen: [[28, 38], [42, 47]] };
const FPS = 30;
const PORT = 9343;
const asked = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(join(tmpdir(), "cognis-clips-"));

/** The parts of the score, joined with a 40 ms blend and faded at the end, as a WAV file. */
function sound(parts, target) {
  const wav = join(work, "score.wav");
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16", join(here, "../../web/public/film/score.m4a"), wav]);
  const b = readFileSync(wav);
  let at = 12;
  while (b.toString("latin1", at, at + 4) !== "data") at += 8 + b.readUInt32LE(at + 4);
  const channels = b.readUInt16LE(22), rate = b.readUInt32LE(24), frames = Math.floor(b.readUInt32LE(at + 4) / 2 / channels);
  const read = (n, c) => (n < 0 || n >= frames ? 0 : b.readInt16LE(at + 8 + (n * channels + c) * 2));
  const total = parts.reduce((s, [from, to]) => s + (to - from) * rate, 0), blend = Math.round(0.04 * rate);
  const made = Buffer.alloc(44 + total * channels * 2);
  made.write("RIFF", 0); made.writeUInt32LE(made.length - 8, 4); made.write("WAVEfmt ", 8); made.writeUInt32LE(16, 16); made.writeUInt16LE(1, 20); made.writeUInt16LE(channels, 22);
  made.writeUInt32LE(rate, 24); made.writeUInt32LE(rate * channels * 2, 28); made.writeUInt16LE(channels * 2, 32); made.writeUInt16LE(16, 34); made.write("data", 36); made.writeUInt32LE(total * channels * 2, 40);
  let n = 0;
  parts.forEach(([from, to], i) => {
    for (let k = 0; k < (to - from) * rate; k += 1, n += 1) {
      const mix = i > 0 && k < blend ? k / blend : 1;
      const level = Math.min(1, n / (0.02 * rate), (total - n) / (0.6 * rate));
      for (let c = 0; c < channels; c += 1) {
        const before = mix < 1 ? read(parts[i - 1][1] * rate + k, c) * (1 - mix) : 0;
        made.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round((read(from * rate + k, c) * mix + before) * level))), 44 + (n * channels + c) * 2);
      }
    }
  });
  writeFileSync(target, made);
}

const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(work, "chrome")}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"], { stdio: "ignore" });
try {
  let page;
  for (let i = 0; i < 100 && page === undefined; i += 1) {
    await sleep(200);
    page = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === "page"), () => undefined);
  }
  if (page === undefined) throw new Error("Chrome did not start");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const waiting = new Map();
  let id = 0;
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
  const send = (method, params = {}) => new Promise((r) => { id += 1; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1080, height: 1080, deviceScaleFactor: 1, mobile: false });
  for (const [clip, parts] of Object.entries(SCORE).filter(([c]) => asked.length === 0 || asked.includes(c))) {
    const frames = join(work, clip);
    mkdirSync(frames);
    await send("Page.navigate", { url: `file://${join(here, "clips.html")}?clip=${clip}` });
    await sleep(1200);
    await run("document.fonts.ready.then(() => 1)");
    const count = Math.round((await run("LENGTH")) * FPS);
    for (let n = 0; n < count; n += 1) {
      await run(`seek(${n / FPS}).then(() => new Promise((r) => requestAnimationFrame(() => r(1))))`);
      const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 95 });
      writeFileSync(join(frames, `${String(n).padStart(5, "0")}.jpg`), Buffer.from(shot.result.data, "base64"));
    }
    const wav = join(work, `${clip}.wav`), m4a = join(work, `${clip}.m4a`), silent = join(work, `${clip}.mp4`), out = join(here, "video", `${clip}.mp4`);
    sound(parts, wav);
    execFileSync("afconvert", ["-f", "m4af", "-d", "aac", "-b", "192000", wav, m4a]);
    console.log(clip, execFileSync("swift", [join(launch, "encode.swift"), frames, silent, String(FPS), "1080", "1080"]).toString().trim());
    console.log(execFileSync("swift", [join(launch, "mux.swift"), silent, m4a, out]).toString().trim());
  }
  ws.close();
} finally {
  chrome.kill();
  await sleep(800);
  rmSync(work, { recursive: true, force: true });
}
