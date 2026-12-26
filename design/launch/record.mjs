// Records the launch film (/film) to a folder of frames with one headless Chrome, at 1920x1080.
//   node design/launch/record.mjs http://localhost:8787 /tmp/frames
//   swift design/launch/encode.swift /tmp/frames design/launch/cognis-launch.mp4 30
// Needs Google Chrome and, to encode, macOS. Nothing is installed.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [site = "http://localhost:8787", out = join(tmpdir(), "cognis-film")] = process.argv.slice(2);
const FPS = 30;
const SECONDS = 33.4;
const PORT = 9341;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "cognis-chrome-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${home}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"], { stdio: "ignore" });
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
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    waiting.get(d.id)?.(d);
    waiting.delete(d.id);
  };
  const send = (method, params = {}) => new Promise((r) => { id += 1; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${site}/film?at=27.5` });
  for (let i = 0; i < 120 && !(await run("document.querySelectorAll('.film-screens img').length === 4 && [...document.images].every((i) => i.complete)")); i += 1) await sleep(250);
  await run("document.fonts.ready.then(() => 1)");
  const count = Math.round(SECONDS * FPS);
  for (let n = 0; n < count; n += 1) {
    await run(`window.dispatchEvent(new CustomEvent("film:seek", { detail: ${n / FPS} })); Promise.all([...document.images].map((i) => i.decode().catch(() => 0))).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1)))))`);
    const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 96 });
    writeFileSync(join(out, `${String(n).padStart(5, "0")}.jpg`), Buffer.from(shot.result.data, "base64"));
    if (n % 100 === 0) console.log(`${n} of ${count}`);
  }
  ws.close();
} finally {
  chrome.kill();
  await sleep(800);
  rmSync(home, { recursive: true, force: true });
}
