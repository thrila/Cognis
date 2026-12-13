// Records the demo video against a LOCAL Cognis (wrangler dev with DEV_SIGNUP=1); never point
// it at the live site, because it signs in with a development key.
//
//   npx wrangler dev --port 8787            (in another terminal)
//   node design/record-demo.mjs <out-dir>   (writes frames/ and demo.mp4 there)
//
// Drives headless Chrome over the DevTools protocol, captures the screen with
// Page.startScreencast, adds a caption bar in the page, and acts as the agent over MCP in the
// middle of the tour. ffmpeg turns the timed frames into a constant 30 fps H.264 video.

import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const ORIGIN = "http://127.0.0.1:8787";
const OUT = resolve(process.argv[2] ?? "demo-out");
const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const W = 1440, H = 810, SCALE = 4 / 3; // frames come out 1920x1080
const CARD = new URL("./demo-card.html", import.meta.url).href;
const TAPE = process.env.DEMO_TAPE ?? "tape_fst5qngyby";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
rmSync(join(OUT, "frames"), { recursive: true, force: true });
mkdirSync(join(OUT, "frames"), { recursive: true });

// --- Chrome over CDP -------------------------------------------------------------------------
const profile = join(OUT, "profile");
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9333", `--user-data-dir=${profile}`, "--hide-scrollbars", "--force-color-profile=srgb", `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch("http://127.0.0.1:9333/json")).json(); if (targets.some((t) => t.type === "page")) break; } catch { /* not up yet */ }
  await sleep(200);
}
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let nextId = 0;
const pending = new Map();
const listeners = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id !== undefined) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  else listeners.forEach((l) => l(m));
});
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expression) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;

await cdp("Page.enable");
await cdp("Runtime.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "no-preference" }] });

// --- Screencast ------------------------------------------------------------------------------
const frames = [];
listeners.push((m) => {
  if (m.method !== "Page.screencastFrame") return;
  const { data, sessionId, metadata } = m.params;
  const file = join(OUT, "frames", `f${String(frames.length).padStart(5, "0")}.jpg`);
  writeFileSync(file, Buffer.from(data, "base64"));
  frames.push({ file, t: metadata.timestamp });
  void cdp("Page.screencastFrameAck", { sessionId });
});

const loaded = () => new Promise((r) => { const l = (m) => { if (m.method === "Page.loadEventFired") { listeners.splice(listeners.indexOf(l), 1); r(); } }; listeners.push(l); });
const go = async (url, settle = 1200) => { const done = loaded(); await cdp("Page.navigate", { url }); await done; await sleep(settle); };

const CAPTION_CSS = "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:99999;max-width:1100px;padding:14px 26px;border-radius:16px;background:rgba(11,11,12,.86);color:#f5f5f7;font:600 22px/30px -apple-system,'Segoe UI',Inter,sans-serif;border:1px solid #2c2c2e;box-shadow:0 10px 40px rgba(0,0,0,.45);backdrop-filter:blur(12px);transition:opacity .3s";
const caption = (text) => js(`(() => { let c = document.getElementById('demo-cap'); if (!c) { c = document.createElement('div'); c.id = 'demo-cap'; c.style.cssText = ${JSON.stringify(CAPTION_CSS)}; document.body.append(c); } c.textContent = ${JSON.stringify(text)}; return true; })()`);
// Animates inside the page (one call, eased), so the scroll takes `ms` however busy the machine is.
const scrollBy = async (px, ms) => {
  await js(`(() => { const y0 = window.scrollY, t0 = performance.now(); const step = (t) => { const k = Math.min(1, (t - t0) / ${ms}); const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; window.scrollTo(0, y0 + ${px} * e); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); return true; })()`);
  await sleep(ms + 100);
};
const scrollTo = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ behavior: 'smooth', block: 'start' })`);
// Scrolls so the element's top sits just under the sticky header, at a steady pace.
const glideTo = async (sel, ms) => { const y = await js(`Math.round((document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect().top ?? 0) - 72)`); await scrollBy(Number(y) || 0, ms); };
const clickText = (text) => js(`(() => { const el = [...document.querySelectorAll('button,a')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)})); el?.click(); return !!el; })()`);
const card = (t, s) => go(`${CARD}?t=${encodeURIComponent(t)}&s=${encodeURIComponent(s)}`, 300);

// --- The agent, over MCP ---------------------------------------------------------------------
let key = null;
let session = null;
const mcp = async (name, args) => {
  const h = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${key}` };
  if (session) h["mcp-session-id"] = session;
  const body = name === "initialize"
    ? { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "demo", version: "1" } } }
    : { jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: args } };
  const r = await fetch(`${ORIGIN}/mcp`, { method: "POST", headers: h, body: JSON.stringify(body) });
  session = r.headers.get("mcp-session-id") ?? session;
  const t = await r.text();
  const line = t.split("\n").find((l) => l.startsWith("data:"));
  const msg = JSON.parse(line ? line.slice(5) : t);
  if (name === "initialize") return msg.result;
  return JSON.parse(msg.result.content[0].text);
};

const STRATEGY = {
  name: "Momentum with a stop",
  universe: { max_pools: 2 },
  entry: { all: [{ metric: "liquidity_usd", op: ">", value: 0 }] },
  size: { type: "pct_equity", value: 40, max_slippage_pct: 50 },
  exit: { any: [{ type: "max_hold_ticks", value: 120 }, { type: "stop_loss_pct", value: 15 }] },
  risk: { max_drawdown_pct: 60, max_open_positions: 2, cooldown_ticks: 5 },
};

// --- The tour --------------------------------------------------------------------------------
// The script's angle (rene-girard): every backtester sells a green P&L; Cognis sells being the
// trader who saw the rug coming, with a proof others can replay. Captions name the practice
// (aping in blind), never a group of people.
const cues = [];
let t0 = null;
const cue = (name) => cues.push({ name, t: Date.now() / 1000 - t0 });

const CONSOLE_CSS = "position:fixed;right:24px;top:76px;z-index:99998;width:430px;padding:14px 16px;border-radius:14px;background:rgba(11,11,12,.92);border:1px solid #2c2c2e;box-shadow:0 10px 40px rgba(0,0,0,.5);font:500 15px/24px 'JetBrains Mono',Consolas,monospace;color:#a1a1a6";
const agentLog = [];
const renderConsole = () => js(`(() => { let c = document.getElementById('demo-agent'); if (!c) { c = document.createElement('div'); c.id = 'demo-agent'; c.style.cssText = ${JSON.stringify(CONSOLE_CSS)}; document.body.append(c); } c.innerHTML = ${JSON.stringify(`<div style="color:#f5f5f7;font-weight:700;margin-bottom:6px">● Claude · MCP</div>`)} + ${JSON.stringify(agentLog)}.map((l) => '<div>' + l + '</div>').join(''); return true; })()`);
const say = async (line) => { agentLog.push(line); await renderConsole(); };

await cdp("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
t0 = Date.now() / 1000;

cue("hook");
await card("Your agent can write a hundred strategies.|Which one actually works?", "Find out here, not in the market.");
await sleep(3600);

await go(`${ORIGIN}/`);
cue("home");
await caption("Cognis is a playground where your agent tries strategies until one works.");
await sleep(3200);
await glideTo("#two-worlds", 2000);
cue("shocks");
await caption("Each one is tested on recorded markets, calm and under stress.");
await sleep(3600);
await glideTo("#product", 2200);
await sleep(1600);

await go(`${ORIGIN}/app/sign-in`);
cue("signin");
await caption("Sign in with GitHub, Google or a Solana wallet. No real funds, ever.");
await sleep(2800);
await clickText("Use a development key");
await sleep(1300);
key = await js("sessionStorage.getItem('cognis.key')");
if (!key) throw new Error("dev sign-in did not store a key");

await go(`${ORIGIN}/app/connect`);
cue("connect");
await caption("Give your agent this config. Claude, Cursor or any MCP client gets the tools.");
await sleep(3600);

await go(`${ORIGIN}/app/runs`);
cue("agent");
await caption("Your agent writes a strategy, then runs the tests itself.");
await renderConsole();
await sleep(700);
await say("→ initialize");
await mcp("initialize");
await sleep(500);
await say(`→ create_strategy <span style="color:#f5f5f7">"${STRATEGY.name}"</span>`);
const s = await mcp("create_strategy", { strategy: STRATEGY });
const ref = `${s.id}@${s.version}`;
await say(`<span style="color:#30d158">✓ ${ref}</span>`);
await sleep(700);
await say(`→ start_run scenario=<span style="color:#f5f5f7">calm</span>`);
const calm = await mcp("start_run", { strategy: ref, tape: TAPE, scenario: "calm", seed: "7" });
await say(`<span style="color:#30d158">✓ ${calm.id} · stress ${calm.report?.stress_score ?? "–"}</span>`);
await sleep(700);
cue("rug");
await say(`→ start_run scenario=<span style="color:#ff453a">rug_storm</span>`);
const rug = await mcp("start_run", { strategy: ref, tape: TAPE, scenario: "rug_storm", seed: "7" });
await say(`<span style="color:#ff9f0a">✓ ${rug.id} · stress ${rug.report?.stress_score ?? "–"}</span>`);
await go(`${ORIGIN}/app/runs`, 1200);
await renderConsole();
await caption("It runs the strategy on a calm market, then on the same market under stress.");
await sleep(3000);

await go(`${ORIGIN}/app/runs/${rug.id}`, 2000);
cue("report");
await caption("Then it reads the report: P&L, drawdown, how it handled each shock, a score.");
await sleep(4000);
await scrollBy(600, 2400);
cue("proof");
await caption("Same inputs, same hash. Anyone can replay the test and check it.");
await sleep(3400);

await go(`${ORIGIN}/app/compare?runs=${calm.id},${rug.id}`, 3500);
cue("compare");
await caption("Compare the runs. Keep what holds up, change what breaks, test again.");
await sleep(4200);

await go(`${ORIGIN}/app/scenarios/new`, 1500);
cue("builder");
await caption("Write your own stress tests: five kinds of shock, placed where you choose.");
await sleep(1800);
await clickText("+ Add");
await sleep(1600);
await js(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim().startsWith('Price wick')); b?.click(); const adds = [...document.querySelectorAll('button')].filter((e) => e.textContent.trim().startsWith('+ Add')); adds[1]?.click(); return true; })()`);
await sleep(3400);

cue("end");
await card("Find the one that works.|Then trade it.", "cognis.thrila.dev");
await sleep(4400);
cue("stop");

await cdp("Page.stopScreencast");
ws.close();
chrome.kill();
writeFileSync(join(OUT, "cues.json"), JSON.stringify(cues));

// --- Encode ----------------------------------------------------------------------------------
// The screencast only sends a frame when the page changes, so the last frame (the end card)
// is held from the end cue to the stop cue instead of for a fixed half second. Frame times
// come from the browser's clock, so only the gap between the two cues is used.
const cueAt = (name) => cues.find((c) => c.name === name)?.t ?? 0;
const hold = Math.max(0.5, cueAt("stop") - cueAt("end"));
const lines = [];
frames.forEach((f, i) => {
  const next = frames[i + 1]?.t ?? f.t + hold;
  lines.push(`file '${f.file.replace(/\\/g, "/")}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
});
const list = join(OUT, "frames.txt");
writeFileSync(list, lines.join("\n"));
const mp4 = join(OUT, "demo.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-movflags", "+faststart", mp4]);
console.log(JSON.stringify({ frames: frames.length, seconds: (frames.at(-1).t - frames[0].t).toFixed(1), mp4 }));
