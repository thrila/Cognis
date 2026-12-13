// A strategy, as its agent wrote it, in plain sentences (the Strategies screen). Pure.

export interface Condition {
  readonly metric: string;
  readonly op: string;
  readonly value: number;
  readonly ticks?: number | undefined;
}

export type ExitRule = Condition | { readonly type: string; readonly value: number };

export interface StrategySpec {
  readonly name: string;
  readonly universe: { readonly min_liquidity_usd?: number | undefined; readonly max_pools: number; readonly pools?: readonly string[] | undefined };
  readonly entry: { readonly all: readonly Condition[] } | { readonly any: readonly Condition[] };
  readonly size: { readonly type: string; readonly value: number; readonly max_slippage_pct: number };
  readonly exit: { readonly any: readonly ExitRule[] };
  readonly risk: { readonly max_drawdown_pct: number; readonly max_open_positions: number; readonly cooldown_ticks: number };
}

export interface RuleGroup {
  readonly title: string;
  readonly lines: readonly string[];
}

const METRIC: Readonly<Record<string, { name: string; unit: "usd" | "pct" | "count" | "seconds" }>> = {
  price_usd: { name: "price", unit: "usd" },
  price_change_pct: { name: "price change", unit: "pct" },
  liquidity_usd: { name: "liquidity", unit: "usd" },
  liquidity_change_pct: { name: "liquidity change", unit: "pct" },
  volume_1h_usd: { name: "1-hour volume", unit: "usd" },
  volume_24h_usd: { name: "24-hour volume", unit: "usd" },
  volume_1h_change_pct: { name: "1-hour volume change", unit: "pct" },
  buys: { name: "buys", unit: "count" },
  sells: { name: "sells", unit: "count" },
  ticks_since_update: { name: "seconds since the last update", unit: "seconds" },
};

const OP: Readonly<Record<string, string>> = { ">": "above", "<": "below", ">=": "at least", "<=": "at most" };

const CHANGE = new Set(["price_change_pct", "liquidity_change_pct", "volume_1h_change_pct"]);

const num = (v: number): string => v.toLocaleString("en-US", { maximumFractionDigits: 6 });
const usd = (v: number): string => `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 1 ? 8 : 2 })}`;
const signedPct = (v: number): string => `${v < 0 ? "−" : ""}${num(Math.abs(v))}%`;

/** "1-hour volume change above 100% over 60 s" */
export function conditionText(c: Condition): string {
  const m = METRIC[c.metric];
  if (m === undefined) return `${c.metric} ${c.op} ${num(c.value)}`;
  const value = m.unit === "usd" ? usd(c.value) : m.unit === "pct" ? signedPct(c.value) : m.unit === "seconds" ? `${num(c.value)} s` : num(c.value);
  const window = CHANGE.has(c.metric) ? ` over ${num(c.ticks ?? 60)} s` : "";
  return `${m.name[0]?.toUpperCase() ?? ""}${m.name.slice(1)} ${OP[c.op] ?? c.op} ${value}${window}`;
}

function exitText(r: ExitRule): string {
  if ("metric" in r) return conditionText(r);
  if (r.type === "stop_loss_pct") return `Stop loss: down ${num(r.value)}% from entry`;
  if (r.type === "take_profit_pct") return `Take profit: up ${num(r.value)}% from entry`;
  if (r.type === "max_hold_ticks") return `Held for ${num(r.value)} s`;
  return `${r.type}: ${num(r.value)}`;
}

export function describeStrategy(s: StrategySpec): RuleGroup[] {
  const entryAll = "all" in s.entry;
  const entry = "all" in s.entry ? s.entry.all : s.entry.any;
  const pools = s.universe.pools;
  return [
    {
      title: "Trades in",
      lines: [
        pools !== undefined && pools.length > 0 ? `${String(pools.length)} chosen pools` : `Up to ${num(s.universe.max_pools)} pools`,
        ...(s.universe.min_liquidity_usd !== undefined && s.universe.min_liquidity_usd > 0 ? [`Liquidity at least ${usd(s.universe.min_liquidity_usd)}`] : []),
      ],
    },
    { title: entryAll ? "Buys when all of these hold" : "Buys when any of these holds", lines: entry.map(conditionText) },
    { title: "Sells when any of these happens", lines: s.exit.any.map(exitText) },
    {
      title: "Size",
      lines: [s.size.type === "pct_equity" ? `${num(s.size.value)}% of equity per trade` : `${num(s.size.value)} USDC per trade`, `Slippage limit: ${num(s.size.max_slippage_pct)}%`],
    },
    {
      title: "Risk limits",
      lines: [
        `Drawdown limit: ${num(s.risk.max_drawdown_pct)}%`,
        `At most ${num(s.risk.max_open_positions)} open position${s.risk.max_open_positions === 1 ? "" : "s"}`,
        s.risk.cooldown_ticks === 0 ? "No wait between trades" : `Waits ${num(s.risk.cooldown_ticks)} s between trades`,
      ],
    },
  ];
}
