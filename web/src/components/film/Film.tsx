import { memo, useMemo, type CSSProperties, type ReactNode } from "react";
import { NetworkArbitrumOne, NetworkBase, NetworkBinanceSmartChain, NetworkBitcoin, NetworkEthereum, NetworkSolana, NetworkSui } from "@web3icons/react";
import { AgentMark } from "../agent.js";
import { TokenLogo } from "../ui/TokenLogo.js";
import { VenueMark } from "../ui/VenueMark.js";
import { CORRIDOR_RUNS } from "@/data/corridor-runs";
import { TRADE, TRADE_AT, TRADE_BARS } from "@/data/film-trade";
import { MAP_RETURNS, MAP_STOPS, MAP_TAKES } from "@/data/map-run";
import { pathOf } from "../../domain/corridor.js";
import { coloured } from "../../domain/strategy-file.js";
import { gridOf, ridgesOf } from "../../domain/terrain.js";
import { along, both, CUES, mix, out, pulse, SCENES, SHARED, showing, type Scene } from "./time.js";

// The launch film, drawn at 1920 by 1080. The map, the account's line and the app's screens are
// Cognis's own, not mock-ups: the results in it are simulated, and it says so.

export const W = 1920;
export const H = 1080;
const WISH = "Buy dips in BTC, ETH and SOL while they trend up.";

const at = (style: CSSProperties): CSSProperties => ({ position: "absolute", ...style });
const held = (v: number): number => Math.min(1, Math.max(0, v));
const px = (n: number): string => `${n.toFixed(2)}px`;

export function Film(props: { t: number }): ReactNode {
  const { t } = props;
  return (
    <div className="film" style={{ width: W, height: H }}>
      <Glow t={t} />
      {showing(t).map((s) => (
        <Shot key={s.id} scene={s} t={t} />
      ))}
    </div>
  );
}

/** One soft light that travels through the whole film and ties the scenes together. */
function Glow(props: { t: number }): ReactNode {
  const { t } = props;
  return <i aria-hidden className="film-glow" style={{ transform: `translate(${px(mix(420, 1180, 0.5 + 0.5 * Math.sin(t / 4.2)))}, ${px(mix(120, 560, 0.5 + 0.5 * Math.cos(t / 5.1)))})`, opacity: (0.5 + 0.28 * pulse(t)) * out(t, 0.2, 2) }} />;
}

/** One camera moves through all of it: a scene leaves the way the next one arrives. */
function Shot(props: { scene: Scene; t: number }): ReactNode {
  const { scene, t } = props;
  const next = SCENES[SCENES.indexOf(scene) + 1];
  const enter = scene.id === "logo" ? 1 : out(t, scene.from - SHARED, scene.from + 0.5);
  const gone = next === undefined ? 0 : along(t, scene.to - SHARED, scene.to + SHARED) ** 2;
  const place = (n: 0 | 1 | 2): string => px(scene.move[n] * (1 - enter) - (next?.move[n] ?? 0) * gone);
  // A side move smears for a moment, as a real one would.
  const speed = Math.abs(scene.move[0]) * (1 - enter) + Math.abs(next?.move[0] ?? 0) * gone;
  const Inside = INSIDE[scene.id];
  return (
    <div className="film-shot" style={{ opacity: Math.min(1, enter * 1.5) * (1 - gone), transform: `translate3d(${place(0)}, ${place(1)}, ${place(2)}) scale(${(1 + 0.007 * pulse(t)).toFixed(4)})`, filter: speed > 40 ? `blur(${px(Math.min(9, speed / 90))})` : undefined }}>
      <Inside t={t - scene.from} />
    </div>
  );
}

const INSIDE: Record<Scene["id"], (p: { t: number }) => ReactNode> = { logo: Logo, agent: Agent, code: Code, map: Terrain, markets: Markets, venues: Venues, trade: Trade, limits: Limits, paper: Paper, end: End };

function Words(props: { t: number; from: number; lines: readonly string[]; style?: CSSProperties; size?: number }): ReactNode {
  const { t, from, size = 104 } = props;
  let n = 0;
  return (
    <p className="display film-words" style={at({ left: 130, top: 120, fontSize: size, ...props.style })}>
      {props.lines.map((line) => (
        <span key={line} className="block">
          {line.split(" ").map((w, i) => {
            const k = out(t, from + n * 0.07, from + n * 0.07 + 0.7);
            n += 1;
            return (
              <span key={i} className="film-word">
                <span style={{ transform: `translateY(${px((1 - k) * 110)}) rotate(${((1 - k) * 5).toFixed(2)}deg)`, opacity: k }}>{w}</span>
              </span>
            );
          })}
        </span>
      ))}
    </p>
  );
}
const Simulated = (props: { t: number }): ReactNode => (
  <p className="film-note" style={at({ right: 130, bottom: 84, transform: "translateZ(1px)", zIndex: 2, opacity: out(props.t, 0.5, 1) })}>
    Simulated results
  </p>
);

/* The mark, cut in layers that slide home; the lime piece lands last. */
const band = (top: number, bottom: number): string => `polygon(0 ${String(top)}%, 100% ${String(top)}%, 100% ${String(bottom)}%, 0 ${String(bottom)}%)`;
const SLICES = [
  { cut: band(0, 22), x: -900, turn: 70, at: CUES.logo.layers[0] },
  { cut: band(22, 44), x: 900, turn: -70, at: CUES.logo.layers[1] },
  { cut: "polygon(0 44%, 80% 44%, 71.5% 58%, 71.5% 59.5%, 0 59.5%)", x: -900, turn: 70, at: CUES.logo.layers[2] },
  { cut: band(59.5, 78), x: 900, turn: -70, at: CUES.logo.layers[3] },
  { cut: band(78, 100), x: -900, turn: 70, at: CUES.logo.layers[4] },
  { cut: "polygon(80% 44%, 100% 44%, 100% 59.5%, 71.5% 59.5%, 71.5% 58%)", x: 1300, turn: 0, at: CUES.logo.last },
] as const;
function Mark(props: { t: number; size: number }): ReactNode {
  const { t, size } = props;
  return (
    <span className="film-mark" style={{ width: size, height: size }}>
      {SLICES.map((s, i) => {
        // Home on its beat: it is seen just before and has stopped just after.
        const k = out(t, s.at - 0.3, s.at + 0.2);
        return <img key={i} alt="" src="/brand/cognis-mark-light.png" style={{ clipPath: s.cut, opacity: along(t, s.at - 0.3, s.at - 0.14), transform: `translateX(${px((1 - k) * s.x)}) rotateY(${((1 - k) * s.turn).toFixed(2)}deg)` }} />;
      })}
      <i style={{ opacity: 0.95 * along(t, 1.93, 2) * (1 - along(t, 2, 3)), transform: `scale(${mix(0.3, 3, out(t, 1.93, 3)).toFixed(3)})` }} />
    </span>
  );
}
function Logo(props: { t: number }): ReactNode {
  const { t } = props;
  const slide = out(t, 2, 2.7);
  const named = out(t, 2.25, 3.1);
  return (
    <>
      <Ridges t={t} />
      <div className="film-centre">
        <span style={{ display: "inline-flex", transform: `translateX(${px(mix(330, 0, slide))})` }}>
          <Mark t={t} size={250} />
        </span>
        <span className="display film-name" style={{ clipPath: `inset(-10% ${String(100 - 100 * named)}% -20% 0)`, transform: `translateX(${px(mix(330, 0, slide) + mix(-24, 0, named))})` }}>
          Cognis
        </span>
      </div>
    </>
  );
}

/** Lines rushing to the middle, as the ground the mark is cut from. */
function Ridges(props: { t: number }): ReactNode {
  const { t } = props;
  return (
    <svg width={W} height={H} style={at({ inset: 0 })}>
      {Array.from({ length: 26 }, (_, i) => {
        const k = out(t, 0.02 * i, 0.02 * i + 1.1);
        const y = mix(H * 0.08 + (i / 25) * H * 0.84, H / 2 + (i - 12.5) * 9, both(t, 0.5, 1.6));
        const wide = W * 0.5 * k;
        return <line key={i} x1={W / 2 - wide} x2={W / 2 + wide} y1={y} y2={y} stroke="var(--accent-line)" strokeWidth={1.5} opacity={(0.12 + 0.3 * (i % 3 === 0 ? 1 : 0)) * (1 - along(t, 1.5, 2))} />;
      })}
    </svg>
  );
}

const CIRCLE = [
  { name: "claude", say: "Claude" },
  { name: "codex", say: "Codex" },
  { name: "cursor", say: "Cursor" },
  { name: "gemini", say: "Gemini" },
  { name: "mcp", say: "Any MCP agent" },
] as const;
function Agent(props: { t: number }): ReactNode {
  const { t } = props;
  const typed = Math.round(WISH.length * along(t, ...CUES.agent.typing));
  const tilt = out(t, 0, 1.4);
  const sent = out(t, CUES.agent.send, CUES.agent.send + 0.25);
  return (
    <>
      <Words t={t} from={0.1} lines={["Tell your agent", "what to trade."]} />
      <div className="film-ask" style={at({ left: 130, top: 460, transform: `rotateX(${mix(38, 8, tilt).toFixed(2)}deg) rotateY(${mix(-16, -5, tilt).toFixed(2)}deg)` })}>
        <span>
          {WISH.slice(0, typed)}
          <i style={{ opacity: t % 0.5 < 0.3 && t < CUES.agent.send ? 1 : 0 }} />
        </span>
        <b style={{ transform: `scale(${(1 - 0.1 * Math.sin(Math.PI * along(t, CUES.agent.send - 0.05, CUES.agent.send + 0.2))).toFixed(3)})` }}>{sent > 0.4 ? "Sent" : "Send"}</b>
      </div>
      {CIRCLE.map((a, i) => {
        const land = CUES.agent.agents[i] ?? 0;
        const k = out(t, land - 0.12, land + 0.4);
        return (
          <div key={a.name} className="film-agent" style={at({ left: 130 + i * 336, top: 800, opacity: k, transform: `translateY(${px((1 - k) * 190)}) rotateY(${((1 - k) * 80).toFixed(2)}deg)` })}>
            <AgentMark name={a.name} size={74} />
            {a.say}
          </div>
        );
      })}
    </>
  );
}

const SOURCE = `universe = ["BTC", "ETH", "SOL"]

trend_len = param(120, min=40, max=200)
dip = param(38, min=20, max=50)

trend = ema(close, trend_len)
heat = rsi(close, 14)

def on_bar():
    if close > trend and heat < dip:
        stop = pct(2 * atr(14))
        go_long(stop=stop, target=stop * 2)`;
const LINES = SOURCE.split("\n").map(coloured);
function Code(props: { t: number }): ReactNode {
  const { t } = props;
  const turn = out(t, 0, 2.6);
  return (
    <>
      <Words t={t} from={0} lines={["It writes", "the strategy."]} />
      <p className="film-sub" style={at({ left: 134, top: 372, opacity: out(t, 0.9, 1.6) })}>
        A Python-style file. Yours to change.
      </p>
      <div className="film-code" style={at({ left: 800, top: 150, transform: `rotateY(${mix(-46, -19, turn).toFixed(2)}deg) rotateX(${mix(20, 7, turn).toFixed(2)}deg) translateZ(${px(mix(-260, 60, along(t, 0, 4)))})` })}>
        <p>
          <i />
          trend_pullback.cg
        </p>
        <pre>
          {LINES.map((line, i) => {
            const from = CUES.code.first + i * CUES.code.every;
            const k = out(t, from, from + 0.4);
            return (
              <span key={i} className="block" style={{ opacity: k, transform: `translateX(${px((1 - k) * 90)})` }}>
                {line.length === 0 ? " " : line.map((p, n) => (p.tone === "plain" ? p.text : <span key={n} data-tone={p.tone}>{p.text}</span>))}
              </span>
            );
          })}
        </pre>
      </div>
    </>
  );
}

const PLACES = MAP_STOPS.flatMap((down, r) => MAP_TAKES.map((take, c) => ({ down, along: take, value: MAP_RETURNS[r]?.[c] ?? 0 })));
const WON = PLACES.filter((p) => p.value > 0).length;
const LAND = ridgesOf(gridOf(PLACES), 1860, 860);
const Ridge = memo(function Ridge(props: { i: number }): ReactNode {
  const r = LAND[props.i];
  const a = r?.points[0];
  if (r === undefined || a === undefined) return null;
  const d = pathOf(r.points);
  const zero = (r.foot - r.zero) / Math.max(1, r.foot - r.top);
  return (
    <>
      <linearGradient id={`f${r.key}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={r.foot} y2={r.top - 0.5}>
        <stop offset={zero} stopColor="var(--text-2)" stopOpacity={0.3 + 0.4 * r.near} />
        <stop offset={Math.min(1, zero + 0.06)} stopColor="var(--accent-line)" stopOpacity={0.6 + 0.35 * r.near} />
        <stop offset="1" stopColor="var(--accent-strong)" />
      </linearGradient>
      <path d={`${d}V${String(Math.round(r.foot + 60))}H${String(a.x)}Z`} fill="var(--bg)" />
      <path d={d} fill="none" stroke={`url(#f${r.key})`} strokeWidth={r.tested ? 2.6 : 1.2} strokeOpacity={r.tested ? 1 : 0.6} strokeLinejoin="round" />
    </>
  );
});
function Terrain(props: { t: number }): ReactNode {
  const { t } = props;
  const count = Math.round(PLACES.length * along(t, ...CUES.map.count));
  return (
    <>
      <svg width={1860} height={940} style={at({ left: 30, top: 215, transform: `translateZ(-160px) rotateX(${mix(30, 8, out(t, 0, 3)).toFixed(2)}deg) scale(${mix(0.94, 1.06, along(t, 0, 5.4)).toFixed(4)})` })}>
        {LAND.map((r, i) => {
          const k = out(t, 0.2 + i * 0.042, 0.95 + i * 0.042);
          return (
            <g key={r.key} style={{ opacity: k, transform: `scaleY(${mix(0.02, 1, k).toFixed(4)})`, transformOrigin: `0 ${px(r.foot)}` }}>
              <Ridge i={i} />
            </g>
          );
        })}
      </svg>
      <div style={at({ left: 130, top: 104, opacity: out(t, 0, 0.5) })}>
        <p className="display film-count num">{count}</p>
        <p className="film-sub">versions tested</p>
      </div>
      {[`${String(WON)} made money.`, "None beat luck.", "So none would trade."].map((line, i) => (
        <Words key={line} t={t} from={(CUES.map.said[i] ?? 0) - 0.08} size={66} style={{ left: 720, top: 128 + i * 72 }} lines={[line]} />
      ))}
      <Simulated t={t} />
    </>
  );
}

const WALL = ["BTC", "ETH", "SOL", "HYPE", "DOGE", "SUI", "LINK", "BNB", "NVDA", "TSLA", "AAPL", "SPY", "GOLD", "SILVER", "EURUSD", "GBPUSD", "NEAR", "UNI", "LTC", "JUP", "ZEC", "TRX", "META", "QQQ"];
const NETWORKS = [NetworkSolana, NetworkEthereum, NetworkBitcoin, NetworkBase, NetworkArbitrumOne, NetworkSui, NetworkBinanceSmartChain];
function Markets(props: { t: number }): ReactNode {
  const { t } = props;
  return (
    <>
      <div className="film-wall" style={at({ left: 700, top: -40, transform: `rotateX(28deg) rotateY(-24deg) rotateZ(9deg) translateY(${px(mix(120, -110, along(t, 0, 3.8)))})` })}>
        {WALL.map((s, i) => {
          const far = Math.hypot((i % 6) - 2.5, Math.floor(i / 6) - 1.5);
          const k = out(t, 0.1 + far * 0.13, 0.95 + far * 0.13);
          return (
            <span key={s} style={{ opacity: k, transform: `translateZ(${px((1 - k) * 620 + 34 * Math.sin(t * 1.7 + i))}) scale(${mix(0.5, 1, k).toFixed(3)})` }}>
              <TokenLogo symbol={s} size={104} />
              {s}
            </span>
          );
        })}
      </div>
      <Words t={t} from={0.1} lines={["One strategy.", "Six markets", "at once."]} />
      <p className="film-sub" style={at({ left: 134, top: 500, opacity: out(t, 0.9, 1.5) })}>
        Crypto, stocks, metals, currencies.
      </p>
      <div className="film-nets" style={at({ left: 130, bottom: 104 })}>
        {NETWORKS.map((N, i) => {
          const k = out(t, CUES.markets.networks + i * 0.0625, CUES.markets.networks + 0.5 + i * 0.0625);
          return (
            <span key={i} style={{ opacity: k, transform: `translateY(${px((1 - k) * 80)})` }}>
              <N size={44} variant="branded" />
            </span>
          );
        })}
      </div>
    </>
  );
}

const LIVE = [
  { venue: "garuda", name: "Garuda", text: "Prop firm accounts", markets: ["BTC", "ETH", "SOL", "NVDA", "GOLD"] },
  { venue: "pumpfun", name: "Pump.fun", text: "New Solana tokens", markets: ["SOL"] },
] as const;
const SOON = ["HyroTrader", "Breakout", "FTMO"];
function Venues(props: { t: number }): ReactNode {
  const { t } = props;
  const back = both(t, CUES.venues.soon - 0.3, CUES.venues.soon + 0.3);
  return (
    <>
      <Words t={t} from={0} lines={["Live now."]} style={{ opacity: mix(1, 0.45, back) }} />
      {LIVE.map((v, i) => {
        const land = CUES.venues.live[i] ?? 0;
        const k = out(t, land - 0.2, land + 0.35);
        return (
          <div key={v.name} className="film-venue" style={at({ left: 130 + i * 850, top: 300, opacity: along(t, land - 0.2, land - 0.05), transform: `translateZ(${px((1 - k) * 900 - 90 * back)}) rotateY(${((1 - k) * (i === 0 ? 50 : -50) + (i === 0 ? 7 : -7) * (1 - 0.4 * along(t, 0, 6))).toFixed(2)}deg)` })}>
            <VenueMark venue={v.venue} size={150} />
            <p className="display">{v.name}</p>
            <span>{v.text}</span>
            <span className="film-chips">
              {v.markets.map((m) => (
                <TokenLogo key={m} symbol={m} size={54} />
              ))}
              <b>Paper trading open</b>
            </span>
          </div>
        );
      })}
      <p className="film-sub" style={at({ left: 134, top: 838, opacity: out(t, CUES.venues.soon - 0.1, CUES.venues.soon + 0.3) })}>
        Coming soon
      </p>
      {SOON.map((name, i) => {
        const land = CUES.venues.names[i] ?? 0;
        const k = out(t, land - 0.1, land + 0.4);
        return (
          <p key={name} className="display film-soon" style={at({ left: 480 + i * 480, top: 818, opacity: k, transform: `translateY(${px((1 - k) * 120)})` })}>
            {name}
          </p>
        );
      })}
      <p className="film-note" style={at({ left: 134, bottom: 74, opacity: out(t, 3.5, 4) })}>
        Cognis has no agreement with the venues marked coming soon.
      </p>
    </>
  );
}

const money = (v: number): string => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STEPS = [
  { name: "Signal", say: "Dip in a rising market" },
  { name: "Size", say: `${String(TRADE.size)} BTC` },
  { name: "Order", say: "Buy at the next open" },
  { name: "Filled", say: money(TRADE.entry) },
  { name: "Stop", say: money(TRADE.stop) },
  { name: "Target", say: money(TRADE.target) },
];
/* One order of a real backtest, from the signal to the stop and target that guard it. */
function Trade(props: { t: number }): ReactNode {
  const { t } = props;
  const box = { w: 1130, h: 600 };
  const [low, high] = [TRADE.stop - 250, TRADE.target + 250];
  const y = (v: number): number => ((high - v) / (high - low)) * box.h;
  const wide = box.w / TRADE_BARS.length;
  const before = along(t, ...CUES.trade.bars) * TRADE_AT;
  const after = along(t, CUES.trade.steps[3], 5.7) * (TRADE_BARS.length - TRADE_AT);
  const line = (step: 3 | 4 | 5, price: number, color: string): ReactNode => {
    const k = out(t, CUES.trade.steps[step] - 0.05, CUES.trade.steps[step] + 0.35);
    return <line x1={TRADE_AT * wide} x2={mix(TRADE_AT * wide, box.w, k)} y1={y(price)} y2={y(price)} stroke={color} strokeWidth={4} strokeDasharray={step === 3 ? undefined : "14 10"} opacity={along(k, 0, 0.1)} />;
  };
  return (
    <>
      <Words t={t} from={0} lines={["Then it trades."]} />
      <svg width={box.w} height={box.h} style={at({ left: 130, top: 320, overflow: "visible", transform: `rotateY(${mix(16, 6, out(t, 0, 3)).toFixed(2)}deg)` })}>
        {TRADE_BARS.map(([open, top, bottom, close], i) => {
          const k = held(i < TRADE_AT ? before - i : after - (i - TRADE_AT));
          const up = close >= open;
          const ink = i < TRADE_AT ? "var(--text-2)" : "var(--accent-line)";
          const x = (i + 0.5) * wide;
          return (
            <g key={i} opacity={k} style={{ transform: `translateY(${px((1 - k) * 40)})` }}>
              <line x1={x} x2={x} y1={y(top)} y2={y(bottom)} stroke={ink} strokeWidth={2.5} />
              <rect x={x - wide * 0.32} width={wide * 0.64} y={y(Math.max(open, close))} height={Math.max(3, Math.abs(y(open) - y(close)))} fill={up ? ink : "var(--bg)"} stroke={ink} strokeWidth={2.5} />
            </g>
          );
        })}
        {line(3, TRADE.entry, "var(--text)")}
        {line(4, TRADE.stop, "var(--loss)")}
        {line(5, TRADE.target, "var(--accent-line)")}
      </svg>
      <ol className="film-steps" style={at({ left: 1370, top: 270 })}>
        {STEPS.map((s, i) => {
          const land = CUES.trade.steps[i] ?? 0;
          const k = out(t, land - 0.1, land + 0.3);
          const hit = 1 - along(t, land, land + 0.5);
          return (
            <li key={s.name} style={{ opacity: k, transform: `translateX(${px((1 - k) * 240)}) scale(${(1 + (t >= land ? 0.06 * hit : 0)).toFixed(4)})` }}>
              <i data-tone={s.name === "Stop" ? "firm" : undefined} />
              <b>{s.name}</b>
              <span className="num">{s.say}</span>
            </li>
          );
        })}
      </ol>
      <p className="film-note" style={at({ left: 134, bottom: 74, opacity: out(t, 0.5, 1) })}>
        A simulated order from a real backtest
      </p>
    </>
  );
}

/* A real run that lost: it stopped itself at the person's limit, above the firm's. */
const LOST = CORRIDOR_RUNS.find((r) => r.playbook === "Buy the dip" && r.symbol === "BTC")?.equity ?? [];
const YOURS = 4_775;
const FIRMS = 4_700;
function Limits(props: { t: number }): ReactNode {
  const { t } = props;
  const box = { left: 130, top: 430, w: 1660, h: 500 };
  const y = (v: number): number => ((5_060 - v) / 400) * box.h;
  const shape = useMemo(() => {
    const end = LOST.findIndex((v) => v <= YOURS + 1);
    const kept = LOST.slice(0, end < 0 ? undefined : end + 1);
    return kept.map((v, i) => ({ x: (i / Math.max(1, kept.length - 1)) * box.w * 0.72, y: y(v) }));
  }, []);
  const k = both(t, ...CUES.limits.line);
  // The line is drawn up to the dot, so the two can never be apart.
  const reach = k * (shape.length - 1);
  const [from, to] = [shape[Math.floor(reach)], shape[Math.ceil(reach)]];
  const tip = from === undefined || to === undefined ? undefined : { x: mix(from.x, to.x, reach % 1), y: mix(from.y, to.y, reach % 1) };
  const drawn = tip === undefined ? shape : [...shape.slice(0, Math.floor(reach) + 1), tip];
  const stopped = out(t, CUES.limits.stopped, CUES.limits.stopped + 0.5);
  return (
    <>
      <Words t={t} from={0} lines={["It stops at your limit,", "before the firm's."]} />
      <svg width={box.w} height={box.h + 60} style={at({ left: box.left, top: box.top, overflow: "visible", transform: `rotateX(${mix(34, 12, out(t, 0, 2)).toFixed(2)}deg)` })}>
        <g style={{ opacity: out(t, 0.2, 0.9) }}>
          <line x1={0} x2={box.w * out(t, 0.2, 1.1)} y1={y(YOURS)} y2={y(YOURS)} stroke="var(--accent-line)" strokeWidth={3} />
          <line x1={0} x2={box.w * out(t, 0.35, 1.25)} y1={y(FIRMS)} y2={y(FIRMS)} stroke="var(--loss)" strokeWidth={3} strokeDasharray="4 12" />
        </g>
        <path d={pathOf(drawn)} fill="none" stroke="var(--text)" strokeWidth={5} strokeLinejoin="round" />
        {tip === undefined ? null : (
          <>
            <circle cx={tip.x} cy={tip.y} r={mix(0, 54, stopped)} fill="none" stroke="var(--accent-line)" strokeWidth={3} opacity={1 - stopped} />
            <circle cx={tip.x} cy={tip.y} r={k > 0 ? 11 : 0} fill={stopped > 0 ? "var(--accent-line)" : "var(--text)"} />
          </>
        )}
      </svg>
      <p className="film-tag" data-tone="ours" style={at({ right: 130, top: box.top + y(YOURS) - 66, opacity: out(t, 0.8, 1.3) })}>
        Your limit
      </p>
      <p className="film-tag" data-tone="firm" style={at({ right: 130, top: box.top + y(FIRMS) + 14, opacity: out(t, 1, 1.5) })}>
        Account closes
      </p>
      <p className="film-tag" style={at({ left: box.left + (tip?.x ?? 0) + 34, top: box.top + (tip?.y ?? 0) - 76, opacity: stopped, transform: `translateY(${px((1 - stopped) * 20)})` })}>
        Stopped
      </p>
      <Simulated t={t} />
    </>
  );
}

function Paper(props: { t: number }): ReactNode {
  const { t } = props;
  const k = out(t, 0, 2.2);
  const drift = along(t, 0, 3.8);
  return (
    <>
      <div className="film-screens" style={at({ left: 850, top: 150, transform: `rotateX(${mix(40, 14, k).toFixed(2)}deg) rotateY(${mix(-46, -27, k).toFixed(2)}deg) rotateZ(${mix(12, 4, k).toFixed(2)}deg)` })}>
        {(["result", "home", "build"] as const).map((f, i) => {
          const land = CUES.paper.screens[i] ?? 0;
          const s = out(t, land, land + 0.9);
          return <img key={f} alt="" src={`/film/${f}.webp`} style={{ opacity: s, transform: `translate3d(${px(260 - i * 105)}, ${px(mix(700, i * 78 - 60, s))}, ${px(i * 130 - 260 + drift * 45 * i)})` }} />;
        })}
        <img alt="" className="film-phone" src="/film/phone.webp" style={{ opacity: out(t, CUES.paper.phone - 0.2, CUES.paper.phone + 0.2), transform: `translate3d(${px(-70)}, ${px(mix(900, 330, out(t, CUES.paper.phone - 0.3, CUES.paper.phone + 0.6)))}, ${px(170 + drift * 60)})` }} />
      </div>
      <Words t={t} from={0.15} lines={["Paper first.", "Always."]} />
      <p className="film-sub" style={at({ left: 134, top: 372, opacity: out(t, 0.9, 1.5) })}>
        Twelve hours on live prices
        <br />
        before any real order.
      </p>
    </>
  );
}

function End(props: { t: number }): ReactNode {
  const { t } = props;
  return (
    <div className="film-centre film-end">
      <Mark t={t + CUES.logo.last - CUES.end.last} size={150} />
      <p className="display" style={{ opacity: out(t, 1, 1.6), transform: `translateY(${px((1 - out(t, 1, 1.7)) * 60)})` }}>
        Break it before the market does
      </p>
      <p className="film-url" style={{ opacity: out(t, CUES.end.url, CUES.end.url + 0.6) }}>
        cognis.thrila.dev
      </p>
      <p className="film-note" style={at({ bottom: 84, opacity: out(t, 2.3, 2.9) })}>
        Results shown are simulated. Trading can lose money.
      </p>
    </div>
  );
}
