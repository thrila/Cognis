// Playbooks as the builder edits them: templates, and a plain-English reading of a spec. The
// server owns validation; this file never decides whether a playbook is allowed.

export const TIMEFRAMES = [
  { value: "5m", label: "5 minutes" },
  { value: "15m", label: "15 minutes" },
  { value: "1h", label: "1 hour" },
  { value: "4h", label: "4 hours" },
] as const;

export type Metric = "price" | "change_pct" | "rsi" | "vs_sma_pct" | "vs_high_pct" | "vs_low_pct";
export type Op = ">" | "<" | ">=" | "<=";

export interface Rule {
  metric: Metric;
  op: Op;
  value: number;
  bars?: number | undefined;
}

export interface Spec {
  name: string;
  symbol: string;
  timeframe: string;
  side: "long" | "short";
  entry: { all: Rule[] } | { any: Rule[] };
  exit: { stop_loss_pct: number; take_profit_pct?: number | undefined; max_hold_bars?: number | undefined; any?: Rule[] | undefined };
  risk: { risk_per_trade_pct: number; max_leverage: number; cooldown_bars: number };
}

export const METRICS: readonly { value: Metric; label: string; hint: string; unit: string; bars: boolean }[] = [
  { value: "rsi", label: "RSI", hint: "0 to 100. Under 30 is often called oversold.", unit: "", bars: true },
  { value: "vs_sma_pct", label: "Distance from average", hint: "Percent above (+) or below (-) the average close.", unit: "%", bars: true },
  { value: "vs_high_pct", label: "Against recent high", hint: "Above 0 is a new high.", unit: "%", bars: true },
  { value: "vs_low_pct", label: "Against recent low", hint: "Below 0 is a new low.", unit: "%", bars: true },
  { value: "change_pct", label: "Price change", hint: "Percent move over the look-back.", unit: "%", bars: true },
  { value: "price", label: "Price", hint: "The last closed price in dollars.", unit: "$", bars: false },
];

export const OPS: readonly { value: Op; label: string }[] = [
  { value: ">", label: "is above" },
  { value: "<", label: "is below" },
  { value: ">=", label: "is at least" },
  { value: "<=", label: "is at most" },
];

const opWord = (op: Op): string => OPS.find((o) => o.value === op)?.label ?? op;

export function ruleText(r: Rule): string {
  const bars = String(r.bars ?? 14);
  const v = String(r.value);
  switch (r.metric) {
    case "price":
      return `price ${opWord(r.op)} $${v}`;
    case "rsi":
      return `RSI(${bars}) ${opWord(r.op)} ${v}`;
    case "change_pct":
      return `the ${bars}-bar change ${opWord(r.op)} ${v}%`;
    case "vs_sma_pct":
      return `the gap to the ${bars}-bar average ${opWord(r.op)} ${v}%`;
    case "vs_high_pct":
      return `the gap to the ${bars}-bar high ${opWord(r.op)} ${v}%`;
    case "vs_low_pct":
      return `the gap to the ${bars}-bar low ${opWord(r.op)} ${v}%`;
  }
}

export const rulesOf = (e: Spec["entry"]): { mode: "all" | "any"; rules: Rule[] } => ("all" in e ? { mode: "all", rules: e.all } : { mode: "any", rules: e.any });

/** The whole playbook in a few sentences, so a person can check it says what they meant. */
export function readOut(s: Spec): string {
  const { mode, rules } = rulesOf(s.entry);
  const when = rules.map(ruleText).join(mode === "all" ? " and " : " or ");
  const exits = [`${String(s.exit.stop_loss_pct)}% against you`];
  if (s.exit.take_profit_pct !== undefined) exits.push(`${String(s.exit.take_profit_pct)}% in your favour`);
  if (s.exit.max_hold_bars !== undefined) exits.push(`${String(s.exit.max_hold_bars)} bars`);
  for (const r of s.exit.any ?? []) exits.push(ruleText(r));
  return `${s.side === "long" ? "Buy" : "Sell short"} ${s.symbol} when ${when}, checked at each ${s.timeframe} close. Close at ${exits.join(", or ")}. Risk ${String(s.risk.risk_per_trade_pct)}% of equity a trade, up to ${String(s.risk.max_leverage)}x.`;
}

export interface Template {
  id: string;
  title: string;
  idea: string;
  spec: Spec;
}

const RISK = { risk_per_trade_pct: 0.5, max_leverage: 3, cooldown_bars: 2 };

/** Starting points, not recommendations: each says only what it does. */
export const TEMPLATES: readonly Template[] = [
  {
    id: "dip",
    title: "Buy the dip",
    idea: "Buys when momentum is washed out but price has not collapsed below its average.",
    spec: { name: "SOL dip buyer", symbol: "SOL", timeframe: "1h", side: "long", entry: { all: [{ metric: "rsi", op: "<", value: 35, bars: 14 }, { metric: "vs_sma_pct", op: ">", value: -6, bars: 100 }] }, exit: { stop_loss_pct: 1.5, take_profit_pct: 3, max_hold_bars: 24 }, risk: RISK },
  },
  {
    id: "breakout",
    title: "Breakout",
    idea: "Buys a close above the last two days' high and lets it run.",
    spec: { name: "BTC breakout", symbol: "BTC", timeframe: "1h", side: "long", entry: { all: [{ metric: "vs_high_pct", op: ">", value: 0, bars: 48 }] }, exit: { stop_loss_pct: 1.2, take_profit_pct: 3.6, max_hold_bars: 48 }, risk: RISK },
  },
  {
    id: "fade",
    title: "Fade the spike",
    idea: "Sells short when price stretches far above its average.",
    spec: { name: "ETH spike fade", symbol: "ETH", timeframe: "1h", side: "short", entry: { all: [{ metric: "vs_sma_pct", op: ">", value: 3, bars: 50 }, { metric: "rsi", op: ">", value: 70, bars: 14 }] }, exit: { stop_loss_pct: 1.5, take_profit_pct: 2.5, max_hold_bars: 24 }, risk: RISK },
  },
  {
    id: "breakdown",
    title: "Breakdown",
    idea: "Sells short on a close below the last two days' low.",
    spec: { name: "SOL breakdown", symbol: "SOL", timeframe: "1h", side: "short", entry: { all: [{ metric: "vs_low_pct", op: "<", value: 0, bars: 48 }] }, exit: { stop_loss_pct: 1.2, take_profit_pct: 3.6, max_hold_bars: 48 }, risk: RISK },
  },
];
