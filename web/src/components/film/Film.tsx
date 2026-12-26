import { memo, useMemo, type CSSProperties, type ReactNode } from "react";
import { NetworkArbitrumOne, NetworkBase, NetworkBinanceSmartChain, NetworkBitcoin, NetworkEthereum, NetworkSolana, NetworkSui } from "@web3icons/react";
import { AgentMark } from "../agent.js";
import { TokenLogo } from "../ui/TokenLogo.js";
import { CORRIDOR_RUNS } from "@/data/corridor-runs";
import { MAP_RETURNS, MAP_STOPS, MAP_TAKES } from "@/data/map-run";
import { pathOf } from "../../domain/corridor.js";
import { coloured } from "../../domain/strategy-file.js";
import { gridOf, ridgesOf } from "../../domain/terrain.js";
import { along, both, mix, out, SHARED, showing, type Scene } from "./time.js";

// The launch film, drawn at 1920 by 1080. The map, the account's line and the app's screens are
// Cognis's own, not mock-ups: the results in it are simulated, and it says so.

export const W = 1920;
export const H = 1080;
const WISH = "Buy dips in BTC, ETH and SOL while they trend up.";

const at = (style: CSSProperties): CSSProperties => ({ position: "absolute", ...style });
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
  return <i aria-hidden className="film-glow" style={{ transform: `translate(${px(mix(420, 1180, 0.5 + 0.5 * Math.sin(t / 4.2)))}, ${px(mix(120, 560, 0.5 + 0.5 * Math.cos(t / 5.1)))})`, opacity: 0.55 * out(t, 0.2, 2) }} />;
}

/** The camera flies through each scene and on to the next. */
function Shot(props: { scene: Scene; t: number }): ReactNode {
  const { scene, t } = props;
  const enter = scene.id === "logo" ? 1 : out(t, scene.from - SHARED, scene.from + 0.7);
  const leave = scene.id === "end" ? 0 : both(t, scene.to - SHARED, scene.to + SHARED);
  const Inside = INSIDE[scene.id];
  return (
    <div className="film-shot" style={{ opacity: Math.min(1, enter * 1.4) * (1 - leave), transform: `translateZ(${px(mix(-700, 0, enter) + 620 * leave)})` }}>
      <Inside t={t - scene.from} />
    </div>
  );
}

const INSIDE: Record<Scene["id"], (p: { t: number }) => ReactNode> = { logo: Logo, agent: Agent, code: Code, map: Terrain, markets: Markets, limits: Limits, paper: Paper, end: End };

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
  { cut: band(0, 22), x: -900, turn: 70, at: 0.35 },
  { cut: band(22, 44), x: 900, turn: -70, at: 0.47 },
  { cut: "polygon(0 44%, 80% 44%, 71.5% 58%, 71.5% 59.5%, 0 59.5%)", x: -900, turn: 70, at: 0.59 },
  { cut: band(59.5, 78), x: 900, turn: -70, at: 0.71 },
  { cut: band(78, 100), x: -900, turn: 70, at: 0.83 },
  { cut: "polygon(80% 44%, 100% 44%, 100% 59.5%, 71.5% 59.5%, 71.5% 58%)", x: 1300, turn: 0, at: 1.35 },
] as const;
function Mark(props: { t: number; size: number }): ReactNode {
  const { t, size } = props;
  return (
    <span className="film-mark" style={{ width: size, height: size }}>
      {SLICES.map((s, i) => {
        const k = out(t, s.at, s.at + 0.85);
        return <img key={i} alt="" src="/brand/cognis-mark-light.png" style={{ clipPath: s.cut, opacity: along(t, s.at, s.at + 0.18), transform: `translateX(${px((1 - k) * s.x)}) rotateY(${((1 - k) * s.turn).toFixed(2)}deg)` }} />;
      })}
      <i style={{ opacity: 0.85 * along(t, 1.75, 1.9) * (1 - along(t, 1.9, 2.7)), transform: `scale(${mix(0.3, 2.4, out(t, 1.75, 2.7)).toFixed(3)})` }} />
    </span>
  );
}
function Logo(props: { t: number }): ReactNode {
  const { t } = props;
  const slide = both(t, 1.95, 2.65);
  return (
    <>
      <Ridges t={t} />
      <div className="film-centre">
        <span style={{ display: "inline-flex", transform: `translateX(${px(mix(330, 0, slide))})` }}>
          <Mark t={t} size={250} />
        </span>
        <span className="display film-name" style={{ clipPath: `inset(-10% ${String(100 - 100 * slide)}% -20% 0)`, transform: `translateX(${px(mix(-90, 0, slide))})` }}>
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
        return <line key={i} x1={W / 2 - wide} x2={W / 2 + wide} y1={y} y2={y} stroke="var(--accent-line)" strokeWidth={1.5} opacity={(0.12 + 0.3 * (i % 3 === 0 ? 1 : 0)) * (1 - along(t, 1.1, 1.7))} />;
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
  const typed = Math.round(WISH.length * along(t, 0.7, 2.5));
  const tilt = out(t, 0, 1.4);
  const sent = out(t, 2.7, 3.1);
  return (
    <>
      <Words t={t} from={0.1} lines={["Tell your agent", "what to trade."]} />
      <div className="film-ask" style={at({ left: 130, top: 460, transform: `rotateX(${mix(38, 8, tilt).toFixed(2)}deg) rotateY(${mix(-16, -5, tilt).toFixed(2)}deg)` })}>
        <span>
          {WISH.slice(0, typed)}
          <i style={{ opacity: t % 0.9 < 0.55 && t < 2.8 ? 1 : 0 }} />
        </span>
        <b style={{ transform: `scale(${(1 - 0.1 * Math.sin(Math.PI * along(t, 2.6, 2.9))).toFixed(3)})` }}>{sent > 0.4 ? "Sent" : "Send"}</b>
      </div>
      {CIRCLE.map((a, i) => {
        const k = out(t, 2.7 + i * 0.12, 3.5 + i * 0.12);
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
          trend_pullback.py
        </p>
        <pre>
          {LINES.map((line, i) => {
            const k = out(t, 0.25 + i * 0.13, 0.85 + i * 0.13);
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
  const count = Math.round(PLACES.length * along(t, 0.3, 2.3));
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
      <Words t={t} from={2.7} size={66} style={{ left: 720, top: 128 }} lines={[`${String(WON)} made money.`, "None beat luck.", "So none would trade."]} />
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
          const k = out(t, 1.1 + i * 0.05, 1.7 + i * 0.05);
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
  const k = both(t, 0.5, 2.5);
  // The line is drawn up to the dot, so the two can never be apart.
  const reach = k * (shape.length - 1);
  const [from, to] = [shape[Math.floor(reach)], shape[Math.ceil(reach)]];
  const tip = from === undefined || to === undefined ? undefined : { x: mix(from.x, to.x, reach % 1), y: mix(from.y, to.y, reach % 1) };
  const drawn = tip === undefined ? shape : [...shape.slice(0, Math.floor(reach) + 1), tip];
  const stopped = out(t, 2.5, 3);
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
          const s = out(t, 0.12 * i, 1.1 + 0.12 * i);
          return <img key={f} alt="" src={`/film/${f}.webp`} style={{ opacity: s, transform: `translate3d(${px(260 - i * 105)}, ${px(mix(700, i * 78 - 60, s))}, ${px(i * 130 - 260 + drift * 45 * i)})` }} />;
        })}
        <img alt="" className="film-phone" src="/film/phone.webp" style={{ opacity: out(t, 0.6, 1.4), transform: `translate3d(${px(-70)}, ${px(mix(900, 330, out(t, 0.6, 1.7)))}, ${px(170 + drift * 60)})` }} />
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
      <Mark t={t + 0.3} size={150} />
      <p className="display" style={{ opacity: out(t, 0.9, 1.6), transform: `translateY(${px((1 - out(t, 0.9, 1.7)) * 60)})` }}>
        Trade the one that holds up
      </p>
      <p className="film-url" style={{ opacity: out(t, 1.4, 2) }}>
        cognis.thrila.dev
      </p>
      <p className="film-note" style={at({ bottom: 84, opacity: out(t, 1.7, 2.3) })}>
        Results shown are simulated. Trading can lose money.
      </p>
    </div>
  );
}
