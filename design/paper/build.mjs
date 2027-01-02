// The lite paper: writes litepaper.html, then prints it to a PDF with headless Chrome.
//   node design/paper/build.mjs web/public/cognis-lite-paper.pdf  (the site serves it; its text is also in web/src/data/paper.ts)
// The landscape on page 7 is drawn from the same 144 tests as the front page (web/src/data/map-run.ts).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAP_RETURNS, MAP_STOPS, MAP_TAKES, MAP_OWN } from "../../web/src/data/map-run.ts";
import { MARK_BOX, MARK_GATE, MARK_INK } from "../../web/src/components/brand/mark.ts";
import { apart, bands, GATE, streamAt } from "../../web/src/domain/streams.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const font = (p) => `data:font/woff2;base64,${readFileSync(join(root, "node_modules/@fontsource-variable", p)).toString("base64")}`;
const LIME = "#b4ff39";
/** As luckBar in src/core/sweep.ts, which Node cannot load on its own. */
const luckBar = (tests) => (tests <= 1 ? 0 : Math.sqrt(2 * Math.log(tests)));

const mark = (style = "") => `<svg viewBox="${MARK_BOX}" style="${style}"><path d="${MARK_INK}" fill="#fff"/><path d="${MARK_GATE}" fill="${LIME}"/></svg>`;

/** The site's ground, still: broad bands pressed together into the gate. */
function ground(w, h, middle, tall, gate) {
  const end = gate ? w * GATE : w * 1.02;
  const xs = Array.from({ length: 61 }, (_, i) => (i / 60) * end);
  const y = (u, x) => middle + streamAt(u, (x / end) * GATE, 6) * tall;
  const fills = ["url(#plain)", "url(#ruled)", "url(#dotted)"];
  const paths = bands(9, 0.62).map(([a, b], i) => `<path fill="${fills[i % 3]}" d="M${xs.map((x) => `${x.toFixed(1)} ${y(a, x).toFixed(1)}`).join("L")}L${[...xs].reverse().map((x) => `${x.toFixed(1)} ${y(b, x).toFixed(1)}`).join("L")}Z"/>`);
  const half = tall * apart(GATE) * 0.8;
  const [l, wide] = [end + 10, half * 3.1];
  const block = gate ? `<path fill="${LIME}" stroke="${LIME}" stroke-width="6" stroke-linejoin="round" d="M${l + half * 1.24} ${middle - half}L${l + wide} ${middle - half}L${l + wide} ${middle + half}L${l} ${middle + half}Z"/>` : "";
  return `<svg class="ground" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs>
    <linearGradient id="plain"><stop offset="0" stop-color="#fff" stop-opacity=".02"/><stop offset="1" stop-color="#fff" stop-opacity=".13"/></linearGradient>
    <pattern id="ruled" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.6" height="7" fill="#fff" opacity=".17"/></pattern>
    <pattern id="dotted" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.15" fill="#fff" opacity=".2"/><circle cx="5.5" cy="5.5" r="1.15" fill="#fff" opacity=".2"/></pattern>
    </defs>${paths.join("")}${block}</svg>`;
}

function landscape() {
  const [cw, ch, left, top] = [47, 23, 46, 6];
  const most = Math.max(...MAP_RETURNS.flat().map(Math.abs));
  const cells = MAP_RETURNS.flatMap((row, r) =>
    row.map((v, c) => {
      const own = MAP_STOPS[r] === MAP_OWN.stop && MAP_TAKES[c] === MAP_OWN.take;
      const a = (0.12 + 0.88 * (Math.abs(v) / most)).toFixed(2);
      return `<rect x="${left + c * cw}" y="${top + r * ch}" width="${cw - 3}" height="${ch - 3}" rx="2" fill="${v > 0 ? LIME : "#8a9994"}" fill-opacity="${v > 0 ? a : (a * 0.45).toFixed(2)}" ${own ? 'stroke="#fff" stroke-width="2"' : ""}/>`;
    }),
  );
  const foot = top + 12 * ch + 13;
  return `<svg viewBox="0 0 612 316" width="100%"><g>${cells.join("")}</g><g class="ax">${MAP_STOPS.map((s, r) => (r % 2 ? "" : `<text x="${left - 8}" y="${top + r * ch + 14}" text-anchor="end">${s}%</text>`)).join("")}${MAP_TAKES.map((s, c) => (c % 2 ? "" : `<text x="${left + c * cw + 22}" y="${foot}" text-anchor="middle">${s}%</text>`)).join("")}<text x="${left}" y="${foot + 18}">Across: profit target. Down: stop. White outline: the strategy as written.</text></g></svg>`;
}

function luck() {
  const [w, h, l, b] = [290, 170, 26, 26];
  const X = (n) => l + (Math.log10(n) / 3) * (w - l - 34);
  const Y = (v) => h - b - (v / 4) * (h - b - 10);
  const pts = Array.from({ length: 91 }, (_, i) => 10 ** (i / 30)).map((n) => `${X(n).toFixed(1)} ${Y(luckBar(n)).toFixed(1)}`);
  const dot = (n) => `<circle cx="${X(n)}" cy="${Y(luckBar(n))}" r="4" fill="${LIME}"/><text class="b" x="${X(n) - 6}" y="${Y(luckBar(n)) - 9}" text-anchor="end">${luckBar(n).toFixed(1)}</text>`;
  return `<svg viewBox="0 0 ${w} ${h}" width="100%"><g class="ax">${[0, 1, 2, 3, 4].map((v) => `<line x1="${l}" x2="${w}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${l - 8}" y="${Y(v) + 3}" text-anchor="end">${v}</text>`).join("")}${[1, 10, 100, 1000].map((n) => `<text x="${X(n)}" y="${h - 8}" text-anchor="middle">${n.toLocaleString("en")}</text>`).join("")}</g><path d="M${pts.join("L")}" fill="none" stroke="${LIME}" stroke-width="2.5"/>${[10, 144, 1000].map(dot).join("")}</svg>`;
}

function kelly() {
  const [w, h, l, b] = [290, 170, 38, 26];
  const X = (t) => l + (t / 5) * (w - l - 8);
  const Y = (v) => h - b - v * (h - b - 10);
  const c = (t) => (t <= 1 ? 0 : 1 - 1 / t ** 2);
  const pts = Array.from({ length: 101 }, (_, i) => i / 20).map((t) => `${X(t).toFixed(1)} ${Y(c(t)).toFixed(1)}`);
  const dot = (t) => `<circle cx="${X(t)}" cy="${Y(c(t))}" r="4" fill="${LIME}"/><text class="b" x="${X(t) + 7}" y="${Y(c(t)) + 15}">${Math.round(c(t) * 100)}%</text>`;
  return `<svg viewBox="0 0 ${w} ${h}" width="100%"><g class="ax">${[0, 0.5, 1].map((v) => `<line x1="${l}" x2="${w}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${l - 6}" y="${Y(v) + 3}" text-anchor="end">${v * 100}%</text>`).join("")}${[0, 1, 2, 3, 4, 5].map((n) => `<text x="${X(n)}" y="${h - 8}" text-anchor="middle">${n}</text>`).join("")}</g><path d="M${pts.join("L")}" fill="none" stroke="${LIME}" stroke-width="2.5"/>${[2, 3].map(dot).join("")}</svg>`;
}

function walk() {
  const [w, bw] = [660, 105];
  const row = (k, y) => `<g>${`<rect x="60" y="${y}" width="${bw * k - 4}" height="26" rx="3" fill="#fff" opacity=".13"/><rect x="${60 + bw * k}" y="${y}" width="${bw - 4}" height="26" rx="3" fill="${LIME}"/><text class="in" x="${60 + bw * k + 10}" y="${y + 17}">Test</text><text class="wt" x="70" y="${y + 17}">Set the size</text><text class="lb" x="0" y="${y + 17}">Round ${k}</text>`}</g>`;
  return `<svg viewBox="0 0 ${w} 142" width="100%"><defs><pattern id="seal" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="8" fill="#fff" opacity=".35"/></pattern></defs>${row(1, 0)}${row(2, 36)}${row(3, 72)}<rect x="${60 + bw * 4 + 6}" y="0" width="${w - 66 - bw * 4}" height="98" rx="3" fill="url(#seal)" stroke="#fff" stroke-opacity=".4"/><rect x="${60 + bw * 4 + 34}" y="32" width="118" height="34" rx="3" fill="#040606"/><text class="wt b" x="${60 + bw * 4 + 93}" y="54" text-anchor="middle">Sealed fifth</text><text class="lb" x="60" y="128">Oldest bars</text><text class="lb" x="${w}" y="128" text-anchor="end">Newest: played once, last</text></svg>`;
}

const now = '<i class="s now">Today</i>';
const off = '<i class="s off">Built, off</i>';
const next = '<i class="s next">Next</i>';
let n = 1;
const page = (title, body, cls = "") => `<section class="page ${cls}"><header>${mark("height:17px")}<b>Cognis</b><span>${title}</span></header>${body}<footer><span>Lite paper, January 2027</span><span>${++n}</span></footer></section>`;

const css = `
@font-face{font-family:Onest;src:url(${font("onest/files/onest-latin-wght-normal.woff2")});font-weight:100 900}
@font-face{font-family:JB;src:url(${font("jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2")});font-weight:100 800}
@page{size:210mm 297mm;margin:0}*{box-sizing:border-box;margin:0;font-variant-ligatures:no-contextual}
html{background:#040606;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:400 14px/1.55 Onest,sans-serif;color:#c3cdc9;width:794px}
.page{position:relative;width:794px;height:1122px;overflow:hidden;background:#040606;padding:96px 64px 70px;break-after:page}
.page:last-child{break-after:auto}
header{position:absolute;top:38px;left:64px;right:64px;display:flex;align-items:center;gap:8px;color:#fff;font-size:13px}header span{margin-left:auto;color:#93a19c}
footer{position:absolute;bottom:32px;left:64px;right:64px;display:flex;justify-content:space-between;font-size:11.5px;color:#84928d}
h1,h2,h3,b,strong{color:#fff}h2{font-weight:500;font-size:38px;line-height:1.08;letter-spacing:-.03em;margin-bottom:16px;max-width:600px}
h3{font-size:16px;font-weight:600;line-height:1.3;margin:24px 0 6px}
p+p{margin-top:10px}.lead{font-size:17px;line-height:1.5;color:#e4eae7;max-width:610px}
b,strong{font-weight:600}
.ground{position:absolute;inset:0}
.cover{padding:0}.cover .in{position:absolute;inset:0;padding:60px 64px;display:flex;flex-direction:column}
.cover h1{font-weight:500;font-size:82px;line-height:.98;letter-spacing:-.045em;margin-top:auto}
.cover .in>p{font-size:19px;line-height:1.5;color:#e4eae7;max-width:530px;margin-top:26px}
.cover .foot{display:flex;justify-content:space-between;margin-top:54px;padding-top:18px;border-top:1px solid #333d3f;color:#93a19c;font-size:13px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:28px}.three{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}
.k{border-top:2px solid ${LIME};padding-top:12px}.k h3{margin-top:0}
table{width:100%;border-collapse:collapse;margin-top:18px}td,th{text-align:left;vertical-align:top;padding:9px 14px 9px 0;border-bottom:1px solid #232c2e;font-size:13px;line-height:1.45}th{color:#93a19c;font-weight:400;font-size:12px}td:first-child{color:#fff;font-weight:600;white-space:nowrap}td:last-child,th:last-child{padding-right:0;white-space:nowrap;text-align:right}
.wrap td:last-child{white-space:normal;text-align:left}.wrap th:last-child{text-align:left}
.s{font-style:normal;white-space:nowrap;font-size:12px;color:#fff;padding-left:11px;border-left:5px solid}.s.now{border-color:${LIME}}.s.off{border-color:#ffb020}.s.next{border-color:#5d6b67}
.eq{margin:14px 0;padding:16px 20px;border-radius:4px;background:#0f1516;color:#fff;font:500 17px/1.6 JB,monospace}.eq small{display:block;font:400 13px/1.5 Onest;color:#a9b6b1;margin-top:4px}
pre{padding:16px 20px;border-radius:4px;background:#0f1516;color:#e4eae7;font:400 12.5px/1.65 JB,monospace}pre em{font-style:normal;color:${LIME}}
.ax text,.lb{font:400 11px Onest;fill:#93a19c}.ax line{stroke:#232c2e}text.b{font:600 12px Onest;fill:#fff}.in{font:600 12px Onest;fill:#0a0f02}.wt{font:400 12px Onest;fill:#fff}
.cap{font-size:12px;color:#93a19c;margin-top:8px}
.loop{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:22px}.loop div{background:#121a1b;padding:13px 14px 15px;border-radius:3px}.loop div:nth-child(8){background:${LIME};color:#1c2a04}.loop div:nth-child(8) b{color:#0a0f02}.loop b{display:block;font-size:15px}.loop span{font-size:12.5px;line-height:1.4;display:block;margin-top:3px}
.rung{display:grid;grid-template-columns:44px 1fr auto;gap:16px;align-items:start;padding:12px 0;border-bottom:1px solid #232c2e}.rung>b{font-size:22px;font-weight:500;letter-spacing:-.02em}
.road{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-top:20px}.road>div{display:flex;flex-direction:column;padding:14px 10px 15px;background:#121a1b;border-radius:3px}.road>div:first-child{background:${LIME};color:#1c2a04}.road>div:first-child b{color:#0a0f02}.road b{font-size:14.5px;line-height:1.25;display:block;margin-bottom:4px;min-height:36px}.road p{font-size:11.6px;line-height:1.35;margin-top:5px}.road b+p{margin-top:0}.road p b{min-height:0}.road p:last-child{margin-top:auto;padding-top:9px;border-top:1px solid rgb(255 255 255/.18)}.road>div:first-child p:last-child{border-color:rgb(0 0 0/.25)}
.nums td{padding-top:11px;padding-bottom:11px;font-size:14px;vertical-align:middle}.nums em{font-style:normal;font-size:28px;font-weight:600;line-height:1;letter-spacing:-.02em;color:${LIME};white-space:nowrap}.roomy td{padding-top:16px;padding-bottom:16px;font-size:14px}
ul{padding-left:17px}li{margin-top:7px}.tight li{margin-top:2px;font-size:13px;line-height:1.45}li::marker{color:${LIME}}
.refs{font-size:12px;color:#93a19c}.refs p+p{margin-top:5px}a{color:inherit}
`;

const pages = [
  `<section class="page cover">${ground(794, 1122, 330, 420, true)}<div class="in"><div style="display:flex;gap:12px;align-items:center;color:#fff;font-size:24px;font-weight:600;letter-spacing:-.02em">${mark("height:34px")}Cognis</div><h1>The agentic<br>trading system</h1><p>Primitives for agents to find an edge, prove it, size it and execute it, in any market with order flow, price discovery and volatility.</p><div class="foot"><span>Lite paper, January 2027</span><span>cognislabs.xyz</span></div></div></section>`,

  page("Thesis", `<h2>Agents can already trade. They cannot yet tell when they should.</h2>
  <p class="lead">A language model can write a strategy in a minute and send an order in a second. What it lacks is everything a trading desk puts between those two acts: clean data, a test that cannot be gamed, a measured edge, a position size, a risk officer and a record.</p>
  <p style="margin-top:14px">Cognis is that missing middle. It gives an agent each of those things as a primitive: a small tool with a defined input, a defined output and a rule it can never break. The agent assembles them into a strategy, monitors it and executes it. The person owns the account, sets the limits and gives the final yes.</p>
  <div class="three" style="margin-top:34px">
    <div class="k"><h3>Edge is measured</h3><p>Every idea is reduced to one number, its expected value per unit of risk after costs, with how sure that number is.</p></div>
    <div class="k"><h3>Proof is enforced</h3><p>The newest fifth of history is sealed. No tool shows it to a person or an agent until the one test that counts.</p></div>
    <div class="k"><h3>Authority is split</h3><p>An agent can research, test, trade on paper and tighten limits. It has no tool that starts trading with real money.</p></div>
  </div>
  <h3 style="margin-top:36px">What we mean by agentic trading</h3>
  <p>A trading bot repeats a rule. An agentic trading system decides which rule is worth running, shows why, notices when it stops working and goes back to look for a better one. That is a loop, and it is only safe if each step can be checked by someone who did not take it.</p>
  <h3>How to read this paper</h3>
  <p>Cognis runs today on paper, with live market prices. Each part of the system is marked with where it stands, so the plan is never mistaken for the product.</p>
  <p style="display:flex;gap:26px;margin-top:16px"><span>${now}: you can use it</span><span>${off}: written, not switched on</span><span>${next}: on the roadmap</span></p>`),

  page("The gap", `<h2>Access is solved. Judgement is not.</h2>
  <p class="lead">In 2026 the big platforms let AI agents in. An agent can now read a market and place an order in seconds. Very little stands between a bad idea and an account.</p>
  <table class="wrap nums"><tr><th>What we know</th><th>The number</th></tr>
  <tr><td>Few get paid</td><td>Of 100,000 traders at ten prop firms, <em>7%</em> ever reached a payout</td></tr>
  <tr><td>Backtests flatter</td><td>Across 888 strategies, how good the backtest looked explained less than <em>2.5%</em> of how they did afterwards</td></tr>
  <tr><td>Most retail accounts lose</td><td>Between <em>74%</em> and <em>89%</em> of European retail CFD accounts lost money</td></tr>
  <tr><td>Tools do not talk</td><td>Charts, a research platform and a bot host come to about <em>$128</em> a month at list price, and none of them knows what the others did</td></tr>
  <tr><td>People are already asking AI</td><td>In a survey of 1,000 US retail investors, <em>53%</em> used AI for investing, and <em>32%</em> would let it trade without approving each order</td></tr></table>
  <p style="margin-top:26px;font-size:17px;line-height:1.5;color:#e4eae7">The last number matters most when set beside the second. People are about to hand agents real authority, on the strength of tests that say almost nothing about what comes next.</p>
  <div class="refs" style="margin-top:40px"><h3>Where the numbers come from</h3><p>Prop payouts: FPFX Tech data reported by Finance Magnates, 2024. Backtests: the Quantopian study of 888 US share strategies, 2016, as summarised by Quantpedia. CFD accounts: ESMA, 2018. Tool prices: TradingView Plus, QuantConnect Researcher and 3Commas Pro on their own pages, 2 January 2027; an example, not an average. Survey: Bridgewise, November 2026, a company that sells AI.</p></div>`),

  page("The gap", `<h2 style="max-width:470px;margin-bottom:28px">What is missing, and what we put there</h2>
  <table class="wrap roomy"><tr><th>Gap</th><th>What Cognis does</th></tr>
  <tr><td>Nobody has to prove anything</td><td>One test on unseen prices that no prop or perps strategy can skip. New tokens prove themselves on paper</td></tr>
  <tr><td>Every market is its own silo</td><td>One agent, one strategy file and one log across prop accounts, perps and new tokens</td></tr>
  <tr><td>An agent gets all the power or none</td><td>It can research, test, trade on paper and tighten limits. It cannot start real trading or loosen one</td></tr>
  <tr><td>It is costly to begin</td><td>Paper is free and needs no venue account, no deposit and no code</td></tr>
  <tr><td>You take the whole platform or nothing</td><td>Small tools that each do one thing. Use one, or build a desk from all of them</td></tr></table>
  <p style="margin-top:30px">Connecting your own agent is not what sets Cognis apart: TradingView, QuantConnect, Composer and Hummingbot allow it too. We have not found a forced test on unseen prices in the public pages of the nine rivals we read, nor one path across these three kinds of market. Most of them trade real money today, and Cognis does not yet.</p>`),

  page("The system", `<h2>One loop, eight primitives</h2>
  <p class="lead">An agent connects over MCP or HTTP and finds 98 tools. Together they make one loop that runs from raw market data to a closed trade and back.</p>
  <div class="loop"><div><b>1. Sense</b><span>Prices, order books, pools, token facts, funding</span></div><div><b>2. Detect</b><span>Patterns and price gaps, against how often they happen anyway</span></div><div><b>3. Assemble</b><span>Signals, stops and variables in one short file</span></div><div><b>4. Shape</b><span>How the edge holds as its variables move</span></div><div><b>5. Stress</b><span>Gaps, crashes, thin books, dead feeds</span></div><div><b>6. Prove</b><span>Walk forward, then the sealed fifth</span></div><div><b>7. Size</b><span>Risk set by the evidence, never by conviction</span></div><div><b>8. Execute</b><span>Orders inside limits, every step logged</span></div></div>
  <table><tr><th>Primitive</th><th>What the agent gets</th><th>Status</th></tr>
  <tr><td>Market state</td><td>Bars from five minutes to four hours, book depth and imbalance, funding, Solana pool prices and fees</td><td>${now}</td></tr>
  <tr><td>Pattern detection</td><td>Seven patterns, each with its record, its base rate and whether the gap is more than luck</td><td>${now}</td></tr>
  <tr><td>Cross-pool edge</td><td>The gap between two pools for the same pair, net of both fees</td><td>${now}</td></tr>
  <tr><td>Strategy file</td><td>One language for perps, prop accounts and new tokens. It is read, never run as code</td><td>${now}</td></tr>
  <tr><td>Edge shape</td><td>Up to 144 versions over as many as four variables, with noise marked</td><td>${now}</td></tr>
  <tr><td>Scenarios</td><td>Real bars replayed with a bad event in them, beside the same bars without it</td><td>${now}</td></tr>
  <tr><td>Paper execution</td><td>Live prices, modelled fees and slippage, a stop on every trade</td><td>${now}</td></tr>
  <tr><td>Real orders</td><td>Prop account orders, and Solana trades signed in the owner’s wallet</td><td>${off}</td></tr>
  <tr><td>Order flow signals</td><td>Order-flow imbalance, flow toxicity, spread mean reversion</td><td>${next}</td></tr></table>`),

  page("Edge detection", `<h2>Edge is expected value that survives its costs</h2>
  <p class="lead">Win rate is a story. Expected value is the measure. Cognis scores every trade in R: what it made after costs, divided by what its stop would have lost.</p>
  <div class="eq">EV = p × W − (1 − p) × L − costs<small>p is how often it wins, W the average win and L the average loss before costs, all in R. A strategy that wins four trades in ten, making 2 R and losing 1 R, has an EV of +0.2 R before costs.</small></div>
  <p>R makes unlike things comparable. A breakout in gold and a token ten minutes old are judged on one scale, so an agent can rank everything it knows by what a unit of risk earns.</p>
  <h3>Is it an edge, or a coincidence?</h3>
  <p>Detecting a pattern is easy. Knowing that it matters is the hard part. For each pattern Cognis counts how often price then went its way, how often price does that anyway, and whether the difference is larger than chance explains. The answer comes back in four plain grades: too few to say, no better than usual, better than usual, worse than usual.</p>
  <div class="two" style="margin-top:26px;align-items:center"><div>${luck()}<p class="cap">Standard errors above zero that the best of N worthless strategies reaches by luck alone. Across: N, versions tried.</p></div>
  <div><h3 style="margin-top:0">The price of trying</h3><p>An agent can test a thousand ideas before lunch, and the best of a thousand worthless ones looks excellent. So the bar rises with every version tried:</p><div class="eq" style="font-size:16px">bar(N) = √(2 ln N)</div><p>One test with a score of 2 is interesting. The best of 144 tests has to pass 3.2 before it means anything.</p></div></div>
  <h3>In detection now, and next</h3>
  <p>Today: breakout, trend cross, big move, squeeze, stretched price, engulfing bar and price level, plus gaps between Solana pools. Next: order-flow imbalance, flow toxicity and pairs that revert, each built from its published formula and tested before any strategy may use it.</p>`),

  page("Edge shape", `<h2>A real edge has a shape</h2>
  <p class="lead">A single good backtest is a point. Move its variables a little and see what happens: a real edge is a plateau, and an overfitted one is a spike.</p>
  <div style="margin-top:22px">${landscape()}</div>
  <p class="cap">One Cognis starter strategy on ETH, 144 versions, hourly prices from Garuda, 23 August to 1 December 2026. Lime made money, grey lost it, and stronger colour means more. ${MAP_RETURNS.flat().filter((v) => v > 0).length} of 144 made money. None passed the bar for luck, so none would trade. Simulated.</p>
  <div class="two" style="margin-top:22px"><div><h3 style="margin-top:0">Optimise the region, not the peak</h3><p>The optimiser spreads its tests evenly across as many as four variables, inside bounds the agent or the person picks. The aim is a wide area that holds up, because the market will never repeat the exact settings that won.</p></div>
  <div><h3 style="margin-top:0">Noise is labelled, not hidden</h3><p>Each version is marked when it has too few trades, when one trade made all the profit, or when it earned in only one stretch of the period. Every result can be opened and checked trade by trade.</p></div></div>
  <h3>When the shape changes</h3>
  <p>Results are also split by the market they happened in: rising, falling or sideways. An edge that lives in only one of them is still useful, as long as the agent knows which. Next, a running strategy will be compared with its own shape all the time, and flagged when it drifts off the plateau it was approved on.</p>`),

  page("Proof and sizing", `<h2>Proven on data nobody has seen</h2>
  <p class="lead">Three rounds walk forward through time. In each, size is set on older bars and tested on newer ones. The rules never change between rounds.</p>
  <div style="margin-top:24px">${walk()}</div>
  <p>A strategy passes if it has positive EV over at least 10 test trades, then again over at least 3 trades on the sealed fifth, without breaking an account limit in either. If the first part fails, the sealed part is not played, and the answer says so without revealing it.</p>
  <p>Then comes the part no history can stand in for: at least twelve hours on paper, at live prices. New tokens have no history to replay, so for them the trial also asks for ten closed trades and a profit after costs.</p>
  <div class="two" style="margin-top:28px;align-items:center"><div><h3 style="margin-top:0">Size follows evidence</h3><p>Kelly’s formula gives the bet that grows an account fastest when the edge is known exactly. It never is. Cognis takes a quarter of Kelly, then cuts it again by how sure the record is.</p><div class="eq" style="font-size:14px">f = E[R] / E[R²]<br>risk = ¼ f (1 − 1/t²)<small>f is full Kelly. t is the average trade over its standard error. At t = 1 or less, there is no Kelly sizing at all.</small></div></div>
  <div>${kelly()}<p class="cap">Share of quarter Kelly allowed. Across: t, how sure the record is.</p></div></div>
  <p style="margin-top:14px">The result can only make a position smaller than the owner’s limits allow, never larger. A record with fewer than ten trades, or one that lost money, stays at a starter size of 0.1% of the account at most.</p>`),

  page("Execution", `<h2>The agent proposes. The limits dispose.</h2>
  <p class="lead">Every entry carries a stop. It then has to fit three sets of limits an agent cannot loosen: the owner’s guardrails, the venue’s own rules, and a loss line that ends the run.</p>
  <div class="two" style="margin-top:24px"><div><h3 style="margin-top:0">What holds today</h3><ul><li>Loss limits sit inside the venue’s own, so Cognis stops before the account breaks.</li><li>While a run is on, limits can be tightened but never loosened.</li><li>An order is written down before it is sent, so a crash cannot send it twice.</li><li>Venue keys are encrypted at rest and never shown to an agent.</li><li>For Solana trades, Cognis prepares and the owner’s wallet signs.</li><li>Every signal, decision, fill and exit is kept in one log. An agent’s notes carry its own name, and it cannot write a fill.</li></ul></div>
  <div><pre>name = "Quiet breakout"
universe = ["BTC", "ETH", "SOL", "GOLD"]
timeframe = "1h"

span = <em>param</em>(48, min=12, max=150, step=6)
top  = highest(high, span)[1]
calm = atr(12) / atr(100)

def on_bar():
  if <em>signal</em>("quiet", calm[1] &lt;= 1) \\
     and <em>signal</em>("breaks out", close > top):
    <em>go_long</em>(stop=1.5, target=4.5,
            trail=1, hold=96)</pre><p class="cap">A whole strategy. The variable becomes a search range, and each named signal keeps its own record.</p></div></div>
  <h3 style="margin-top:30px">Next: the execution vault</h3>
  <p>Letting an agent act for hours while its owner sleeps needs more than an encrypted key. The vault is where that authority will live. It is a design today, with five rules it has to meet before it opens:</p>
  <table class="wrap"><tr><th>Rule</th><th>What it means</th></tr>
  <tr><td>Your account</td><td>Money stays at the venue or in your wallet. Cognis never pools it.</td></tr>
  <tr><td>Trade only</td><td>A key that can withdraw is refused where the venue lets us tell.</td></tr>
  <tr><td>Policy first</td><td>Market, size, loss and time limits are checked inside the vault, before anything is signed.</td></tr>
  <tr><td>Agents hold nothing</td><td>An agent sends an intent. It never sees a key or a signature it could reuse.</td></tr>
  <tr><td>One switch</td><td>The owner can revoke it at once, and an authority nobody renews runs out by itself.</td></tr></table>`),

  page("Markets", `<h2>If it has order flow, price discovery and volatility, it can be traded here</h2>
  <p class="lead">Cognis is not built around an asset class. It asks three things of a market, and everything above works on whatever says yes.</p>
  <div class="three" style="margin-top:22px"><div class="k"><h3>Order flow</h3><p>Someone is buying and someone is selling, and it can be observed.</p></div><div class="k"><h3>Price discovery</h3><p>Those trades move a public price that carries information.</p></div><div class="k"><h3>Volatility</h3><p>The price moves by more than it costs to trade it.</p></div></div>
  <table style="margin-top:26px"><tr><th>Venue</th><th>What trades there</th><th>Status</th></tr>
  <tr><td>Garuda</td><td>Prop accounts: crypto, stocks, currencies, commodities</td><td>${now} on paper</td></tr>
  <tr><td>Phoenix</td><td>Perpetual futures on Solana</td><td>${now} on paper</td></tr>
  <tr><td>Pump.fun</td><td>New Solana tokens</td><td>${now} on paper</td></tr>
  <tr><td>Meteora, Raydium</td><td>Solana liquidity pools</td><td>${now} read only</td></tr>
  <tr><td>Hyperliquid, Drift, Jupiter Perps</td><td>Perpetual futures</td><td>${next}</td></tr>
  <tr><td>Epicentral</td><td>Options</td><td>${next}</td></tr>
  <tr><td>Orca, Kamino</td><td>Liquidity provision</td><td>${next}</td></tr>
  <tr><td>HyroTrader, Breakout, FTMO</td><td>Prop accounts</td><td>${next}</td></tr>
  <tr><td>Polymarket, Kalshi</td><td>Prediction markets</td><td>${next}</td></tr></table>
  <h3>One contract for every venue</h3>
  <p>A venue is an adapter that answers the same questions: what trades, at what price, how deep, under which rules, and how an order is placed. A strategy, a test and a guardrail do not know which venue is behind it.</p>
  <h3>Next: bring your own venue</h3>
  <p>That contract will open to agents. An agent describes a venue’s API, Cognis runs the adapter against a fixed set of checks, and it starts read only. It then earns paper trading, and later real orders, the same way a strategy does. A small exchange, a private desk or a market that launched this morning can then be reached without waiting for us.</p>`),

  page("Data", `<h2>See the orders, not only the price</h2>
  <p class="lead">Edge decays fastest where everyone reads the same chart. The next advantage is deeper data, and an agent that remembers what it saw.</p>
  <div style="margin-top:20px">
  <div class="rung"><b>L1</b><div><strong>Best bid and offer.</strong> Where the market is right now.</div>${now}</div>
  <div class="rung"><b>L2</b><div><strong>Size at each price.</strong> Depth, spread and imbalance, read as of one moment. Recording its history comes next.</div>${now}</div>
  <div class="rung"><b>L3</b><div><strong>Every single order.</strong> Queue position, cancels, orders that refill, and how much of the book is real.</div>${next}</div>
  <div class="rung"><b>L4</b><div><strong>Every order, and the account behind it.</strong> Who is building, who is trapped, and who tends to be right. Only some onchain venues reveal this; Hyperliquid is one.<sup>1</sup></div>${next}</div></div>
  <h3 style="margin-top:28px">Private event datasets</h3>
  <p>Each team’s agents will be able to store what they observe as events: a listing, a liquidation run, a large wallet moving, a headline. Every event is stamped with when it was known, so no test can look ahead. The dataset stays private to its owner.</p>
  <h3>Pattern matching over that history</h3>
  <p>When something odd happens, the agent asks one question: when did the market last look like this, and what came next? Anomaly detection finds the moment, matching finds its relatives, and the same luck test from page 6 decides whether the answer means anything.</p>
  <h3>Compute close to the market</h3>
  <p>Cognis now steps strategies on bars of five minutes and up, and most delay for a user is the network. Faster edges need agents hosted in our cloud, placed in the region nearest each venue, and dedicated or bring-your-own RPC endpoints. We will publish the delay we measure for each venue, and promise no number before then.</p>`),

  page("Hosted agents", `<h2>An agent with a goal, a vault and a way to change its tools</h2>
  <p class="lead">Today your agent works while your app is open. Next, Cognis can run one for you. It gets a job, its own limits and a budget, and it keeps going while you sleep. None of this is built yet.</p>
  <table><tr><th>Part</th><th>What it is</th><th>Status</th></tr>
  <tr><td>A goal</td><td>One sentence, a measure, a deadline, and a loss that ends it. A goal never counts as permission to loosen a limit</td><td>${next}</td></tr>
  <tr><td>A vault</td><td>Its own account and limits. On paper first. Real money would stay in your wallet or at the venue, with a right to trade that runs out</td><td>${next}</td></tr>
  <tr><td>Adapters</td><td>How to read and trade one market. An agent can copy one and change it. Every change passes the same checks again, read only first</td><td>${next}</td></tr>
  <tr><td>A memory</td><td>What it tried, what failed and why, so it does not test the same idea twice</td><td>${next}</td></tr>
  <tr><td>A budget</td><td>What it may spend on thinking in a month. It stops when that is gone</td><td>${next}</td></tr></table>
  <h3>Cheap enough to give everyone one</h3>
  <p>An agent spends most of its life waiting. Waking it, keeping its memory and calling our tools for 30 seconds every 15 minutes comes to about 14 cents a month at today’s prices. Only code it wrote itself needs a sandbox: a small virtual machine with no internet and no keys inside. Even running all day, that adds less than a dollar.</p>
  <p>The model is the real cost: from about $1 a month for a small one that wakes each hour, to $70 for a larger one every 15 minutes. So an agent will wake when something happens, ask a small model whether it matters, and call a larger one only if it does.</p>
  <h3>The order we will build it</h3>
  <ul><li>A goal and a budget, on paper</li><li>Its own paper vault, with several agents side by side</li><li>Adapters it can change, read only</li><li>A real vault, after an outside security review, on one venue and small</li></ul>`),

  page("Moat", `<h2>Models will be rented. Evidence compounds.</h2>
  <p class="lead">Any team can call the same language model tomorrow. What is hard to copy is a system where every claim about a strategy can be checked, and a record that grows with every run.</p>
  <table class="wrap" style="margin-top:24px"><tr><th>Layer</th><th>Why it gets harder to copy</th></tr>
  <tr><td>The proof standard</td><td>One set of gates for every strategy, agent and venue. A result from Cognis means the same thing whoever made it, and the seal holds because no tool can break it.</td></tr>
  <tr><td>The decision log</td><td>Signals, choices, trades passed over and outcomes, in one format. It shows which signals pay and which only look good, and it exists only for strategies that ran here.</td></tr>
  <tr><td>The language</td><td>A strategy file carries its variables, bounds and named signals. Agents can write it, people can read it, and it moves between venues.</td></tr>
  <tr><td>The adapter contract</td><td>Each new venue makes every existing strategy more useful, and each new strategy makes every venue more useful.</td></tr>
  <tr><td>Delegated authority</td><td>Limits an agent cannot widen are what let an owner give it more to do. Trust is earned slowly and is not a feature to be shipped.</td></tr>
  <tr><td>Event memory (next)</td><td>Private datasets that only their owner’s agents can search, and that are worth more each month.</td></tr></table>
  <div class="two" style="margin-top:30px"><div><h3 style="margin-top:0">Who it is for</h3><ul><li><strong>Agent builders</strong> who need a market behind their agent, not a prompt.</li><li><strong>Prop traders</strong> who want to know if a strategy survives the rules before paying for a challenge.</li><li><strong>Onchain traders</strong> who want an agent on new launches with a stop on every entry.</li><li><strong>Small desks</strong> that need one record across venues.</li></ul></div>
  <div><h3 style="margin-top:0">How Cognis can earn</h3><p>Testing and paper trading are free. Three sources are being considered and none is charged today: paid plans for speed, capacity and hosted agents; referral fees from venues, always disclosed; and a share when an author sells access to a proven strategy.</p></div></div>`),

  page("Roadmap", `<h2>Earn each step, then take the next</h2>
  <p class="lead">Stages are ordered by what must be true first. There are no dates, because each stage opens when its gate is met.</p>
  <div class="road"><div><b>Now: paper</b><p>Three venues on live prices</p><p>Tests on unseen data, sizes set by evidence</p><p>Market and limit entries, each with a stop, and a live book check</p><p>Scenarios, pattern alerts, full log</p><p>What each strategy waits for, coin by coin</p><p>Agents over MCP and HTTP</p><p>An app for phone and desktop</p><p><b style="font-size:12px;margin:0;min-height:0">Gate</b>Paper runs that match their tests</p></div>
<div><b>Next: your agent, hosted</b><p>An agent Cognis runs for you, on paper</p><p>A goal with a measure, a deadline and a loss that ends it</p><p>Its own paper vault and limits, and several agents side by side</p><p>Adapters it can copy and change, checked again each time</p><p>A memory, and a monthly budget it cannot pass</p><p>Money in and out of your own wallet, from any device</p><p><b style="font-size:12px;margin:0;min-height:0">Gate</b>Twenty people keep an agent running for two weeks, and none gets past a limit</p></div>
<div><b>After that: real orders</b><p>A real vault: limits checked before signing, and a right to trade that runs out</p><p>One venue at a time, small size first</p><p>Drift watch on running strategies</p><p>Order-flow signals</p><p>Recorded book history</p><p><b style="font-size:12px;margin:0;min-height:0">Gate</b>Outside security review, and real fills checked against the model</p></div>
<div><b>Then: depth</b><p>L3 and L4 data where venues give it</p><p>Private event datasets</p><p>Finding odd moments, and times that looked like them</p><p>Your own RPC endpoint</p><p><b style="font-size:12px;margin:0;min-height:0">Gate</b>Measured delay published for every venue</p></div>
<div><b>Later: open</b><p>Agents add whole new venues</p><p>Agents placed next to a venue, where it offers that</p><p>Options, prediction markets, liquidity provision</p><p>A market for proven strategies</p><p>Team accounts and roles</p><p><b style="font-size:12px;margin:0;min-height:0">Gate</b>Adapter checks that hold for code we did not write</p></div></div>
  <h3 style="margin-top:18px">What is not true yet</h3>
  <ul class="tight"><li>No trade with real money has been made through Cognis. Live orders are built and switched off.</li><li>Fills are estimated from bars, fees and modelled slippage. No backtest uses the order book.</li><li>Passing the gate removes strategies that fail. It cannot promise that one which passed will keep earning.</li><li>Our own starter strategies are examples. Most lose money on recent prices, and the gate says so.</li><li>Cognis is not a low-latency system today.</li></ul>
  <div class="refs" style="margin-top:12px;font-size:11px;line-height:1.45"><p><sup>1</sup> Quicknode, <a href="https://www.quicknode.com/docs/hyperliquid/datasets/l4-book">Hyperliquid L4 book</a>: each order is shown with its owner’s address.</p><p>On luck and many tests: Bailey and López de Prado, <a href="https://papers.ssrn.com/abstract=2460551">The Deflated Sharpe Ratio</a>, 2014. On sizing: Kelly, A New Interpretation of Information Rate, 1956.</p><p style="margin-top:7px">Nothing here is investment advice or an offer. Trading can lose all the money put into it. Contact: david@kierkegaard.space</p></div>`),
];

const html = join(here, "litepaper.html");
writeFileSync(html, `<!doctype html><html lang="en"><meta charset="utf-8"><title>Cognis lite paper</title><style>${css}</style><body>${pages.join("")}</body></html>`);
const out = resolve(process.argv[2] ?? join(here, "cognis-lite-paper.pdf"));
execFileSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${out}`, `file://${html}`], { stdio: "ignore", timeout: 90_000 });
console.log(out);
