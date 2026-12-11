import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AlertOctagon, BarChart, BarChart2, CheckCircle2, TrendingDown, WifiOff, type LucideIcon } from "lucide-react";
import { cx } from "./ui.js";

declare module "react" {
  interface CSSProperties {
    /** Animation delay for the home page motion classes in styles.css. */
    "--d"?: string;
  }
}

// Home page pictures. These are illustrations of what Cognis does, not live data: every one
// says so in its accessible name, and the visible ones carry an "Example" label.

/** Adds "in-view" once the element is on screen, so below-the-fold motion plays when seen. */
function useInView<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el === null || seen) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** A stylised run window: the bot buys, a rug hits, it sells late, equity falls. Loops. */
export function SimWindow(): ReactNode {
  const price = "M0,92 C30,90 50,84 80,86 S130,70 160,66 S210,58 240,52 S280,48 300,50 L304,150 C330,152 360,150 400,153";
  const equity = "M0,40 C40,40 80,38 120,36 S200,28 240,26 S290,24 300,25 L306,58 C340,60 370,59 400,60";
  return (
    <figure className="overflow-hidden rounded-[18px] border border-border bg-surface text-left shadow-[0_30px_80px_rgb(0_0_0/0.12)]" aria-label="Example: a simulated run in which the strategy buys, a rug pull hits and it sells two ticks late">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span aria-hidden className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-text/15" />
          <span className="size-2.5 rounded-full bg-text/15" />
          <span className="size-2.5 rounded-full bg-text/15" />
        </span>
        <span className="truncate text-[12px] text-text-2">
          your strategy <span className="num">v4</span> · Rug storm
        </span>
        <span className="ml-auto rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent">Simulated</span>
      </div>
      {/* Drawn in a 400-wide space and stretched to 800, so labels (placed in the 800-wide
          space) stay near their real size however wide the window is. */}
      <div className="relative px-4 pt-4">
        <span className="text-[12px] font-medium text-text-2">Price · BONK/SOL</span>
        <svg viewBox="0 0 800 200" className="mt-1 h-auto w-full" aria-hidden>
          <g transform="scale(2 1.176)">
            <g className="m-appear">
              <rect x="300" y="0" width="100" height="170" fill="var(--shock-rug_pull)" opacity="0.12" />
            </g>
            {[40, 80, 120].map((y) => (
              <line key={y} x1="0" x2="400" y1={y} y2={y} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            ))}
            <path d={price} pathLength={1} className="m-draw" fill="none" stroke="var(--series-1)" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </g>
          <g className="m-appear">
            <path d="M312,94 l7,11 h-14 z" fill="var(--gain)" />
            <text x="312" y="124" textAnchor="middle" fontSize="13" fill="var(--gain)" fontFamily="var(--font-mono)">
              buy
            </text>
          </g>
          <g className="m-appear">
            <text x="612" y="22" fontSize="13" fontWeight="600" fill="var(--text)">
              Rug pull
            </text>
            <path d="M636,186 l7,-11 h-14 z" fill="var(--loss)" />
            <text x="652" y="166" fontSize="13" fill="var(--loss)" fontFamily="var(--font-mono)">
              sold 2 ticks late
            </text>
          </g>
        </svg>
      </div>
      <div className="px-4 pb-2">
        <span className="text-[12px] font-medium text-text-2">Equity</span>
        <svg viewBox="0 0 800 80" className="mt-1 h-auto w-full" aria-hidden>
          <g transform="scale(2 1.14)">
            <path d={equity} pathLength={1} className="m-draw" fill="none" stroke="var(--series-3)" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
      </div>
      <dl className="grid grid-cols-3 border-t border-border">
        {[
          ["Stress score", "41/100", "text-warn"],
          ["P&L", "↓ −61.2%", "text-loss"],
          ["Exit", "+2 ticks", "text-loss"],
        ].map(([k, v, tone]) => (
          <div key={k} className="border-r border-border px-3 py-2 last:border-r-0">
            <dt className="text-[11px] text-text-2">{k}</dt>
            <dd className={cx("text-[17px] font-semibold num", tone)}>{v}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

const SHOCKS: readonly [string, LucideIcon, string][] = [
  ["Rug pull", AlertOctagon, "--shock-rug_pull"],
  ["Liquidity drain", TrendingDown, "--shock-liquidity_drain"],
  ["Price wick", BarChart, "--shock-price_wick"],
  ["Fake volume", BarChart2, "--shock-fake_volume"],
  ["Stale feed", WifiOff, "--shock-stale_feed"],
];

/** Step 1: one-second bars from a recorded market. */
export function TapeBars(): ReactNode {
  const bars = [14, 18, 15, 22, 26, 24, 30, 28, 34, 31, 38, 36, 42, 40, 46, 44, 50, 47, 52, 49];
  return (
    <svg viewBox="0 0 200 60" className="h-16 w-full" aria-hidden>
      {bars.map((h, i) => (
        <rect key={i} x={i * 10 + 1} y={60 - h} width="7" height={h} rx="1.5" fill={i % 4 === 3 ? "var(--loss)" : "var(--gain)"} opacity="0.85" />
      ))}
    </svg>
  );
}

/** Step 2: the five shocks, each with its colour, icon and name. */
export function ShockRow(): ReactNode {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="The five shocks">
      {SHOCKS.map(([name, Icon, color]) => (
        <li key={name} className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-surface px-2 text-[12px] font-medium">
          <span aria-hidden className="inline-flex size-4 items-center justify-center rounded-full" style={{ background: `var(${color})` }}>
            <Icon size={11} strokeWidth={2.25} color="#000" />
          </span>
          {name}
        </li>
      ))}
    </ul>
  );
}

/** Step 3: a report you can check. */
export function ProofTile(): ReactNode {
  return (
    <div className="rounded-[10px] border border-border bg-bg p-3 text-[12px]">
      <div className="flex items-baseline justify-between">
        <span className="text-text-2">Stress score</span>
        <span className="text-[20px] font-semibold num">68/100</span>
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-text-2">
        <CheckCircle2 aria-hidden size={14} className="text-gain" />
        <span>
          Report hash <span className="num text-text">9f3c…e1a7</span> on Solana devnet
        </span>
      </div>
    </div>
  );
}

const LOG: readonly [string, string][] = [
  ["call", "create_strategy  breakout v1"],
  ["call", "start_run  rug_storm"],
  ["out", "stress 31 · held through the rug, −74%"],
  ["call", "explain_run"],
  ["out", "“entered on fake volume; no exit on liquidity loss”"],
  ["call", "create_strategy  v2  + exit when liquidity −30%"],
  ["out", "stress 44 · …"],
  ["call", "create_strategy  v6"],
  ["out", "stress 78 on tuning tapes"],
  ["call", "run_study_test  (held-back tapes)"],
  ["ok", "stress 74 out-of-sample · passes the pre-set bar"],
];

const VERSIONS: readonly [string, number][] = [
  ["v1", 31],
  ["v2", 44],
  ["v3", 52],
  ["v4", 63],
  ["v5", 71],
  ["v6", 78],
];

/** The agent loop: what it calls, and how its score moves version by version. */
export function AgentLoop(): ReactNode {
  const [ref, seen] = useInView<HTMLDivElement>();
  return (
    <div ref={ref} className={cx("grid gap-4 lg:grid-cols-2", seen && "in-view")}>
      <figure className="card overflow-hidden" aria-label="Example: an agent's tool calls while it improves a strategy">
        <figcaption className="border-b border-border px-3 py-2 text-[12px] text-text-2">Agent ↔ Cognis over MCP · Example</figcaption>
        <ol className="space-y-1 p-3 font-mono text-[12px] leading-[18px]">
          {LOG.map(([kind, text], i) => (
            <li key={i} className={cx("m-line flex gap-2", kind === "out" && "pl-4 text-text-2", kind === "ok" && "pl-4 font-semibold text-gain")} style={{ "--d": `${String(i * 0.18)}s` }}>
              {kind === "call" ? (
                <span aria-hidden className="text-accent">
                  →
                </span>
              ) : null}
              <span className="min-w-0 break-words">{text}</span>
            </li>
          ))}
        </ol>
      </figure>
      <figure className="card flex flex-col p-4" aria-label="Example: stress score rises from 31 at version 1 to 78 at version 6, then scores 74 on held-back test tapes">
        <figcaption className="text-[12px] text-text-2">Stress score per version · Example</figcaption>
        <div className="mt-4 flex min-h-44 flex-1 items-end gap-2">
          {VERSIONS.map(([v, score], i) => (
            <div key={v} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[12px] font-semibold num">{score}</span>
              <div className="m-grow w-full rounded-t-md bg-accent/70" style={{ height: `${String(score)}%`, "--d": `${String(i * 0.12)}s` }} />
              <span className="text-[11px] text-text-2 num">{v}</span>
            </div>
          ))}
          <div aria-hidden className="mx-1 h-full w-px border-l border-dashed border-border" />
          <div className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[12px] font-semibold text-gain num">74</span>
            <div className="m-grow w-full rounded-t-md bg-gain/70" style={{ height: "74%", "--d": "0.9s" }} />
            <span className="text-[11px] font-medium text-gain">test</span>
          </div>
        </div>
        <p className="mt-3 text-[12px] text-text-2">Tuning tapes on the left. The test tapes stay hidden until the end, so the last bar can't be gamed.</p>
      </figure>
    </div>
  );
}

/** The same strategy's equity in a calm and a stormy replay of one market. */
export function TwoWorlds(): ReactNode {
  const calm = "M0,70 L40,66 L80,62 L120,64 L160,55 L200,50 L240,46 L280,40 L320,36";
  const storm = "M0,70 L40,68 L80,64 L120,66 L140,64 L150,104 L200,108 L240,112 L280,110 L320,114";
  return (
    <svg viewBox="0 0 320 130" className="h-auto w-full" role="img" aria-labelledby="tw-t">
      <title id="tw-t">Example: the same strategy's equity climbs in a calm market and falls sharply at a rug pull in a stormy one.</title>
      <rect x="140" y="0" width="180" height="130" fill="var(--shock-rug_pull)" opacity="0.1" />
      <path d={calm} fill="none" stroke="#0a84ff" strokeWidth="2.5" />
      <path d={storm} fill="none" stroke="#ff9f0a" strokeWidth="2.5" strokeDasharray="6 4" />
    </svg>
  );
}
