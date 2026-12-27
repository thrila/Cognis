import { PlaybookInput, type PlaybookMetric } from "./playbook.js";
import type { z } from "zod";

// An older rules playbook as a strategy file that asks for the same trades (SPEC.md "Strategy
// files"). Its numbers become variables. The old version is untouched: saving the file makes a new
// one, which has to pass validation itself.

type Rules = z.output<typeof PlaybookInput>;
type Rule = Extract<Rules["entry"], { all: unknown }>["all"][number];

const DEFAULT_BARS = 14;
const SAID: Readonly<Record<PlaybookMetric, (n: number) => string>> = {
  price: () => "close",
  change_pct: (n) => `change(close, ${String(n)})`,
  rsi: (n) => `rsi(close, ${String(n)})`,
  vs_sma_pct: (n) => `(close / sma(close, ${String(n)}) - 1) * 100`,
  vs_high_pct: (n) => `(close / highest(high, ${String(n)})[1] - 1) * 100`,
  vs_low_pct: (n) => `(close / lowest(low, ${String(n)})[1] - 1) * 100`,
};
const NAMED: Readonly<Record<PlaybookMetric, string>> = { price: "price", change_pct: "change", rsi: "rsi", vs_sma_pct: "gap", vs_high_pct: "above_high", vs_low_pct: "below_low" };
const LABEL: Readonly<Record<PlaybookMetric, string>> = { price: "Price", change_pct: "Change, %", rsi: "RSI", vs_sma_pct: "Gap to average, %", vs_high_pct: "Against the high, %", vs_low_pct: "Against the low, %" };

const tidy = (v: number): number => Number(v.toPrecision(6));
/** Bounds around a value, for a variable that had none. */
function bounds(metric: PlaybookMetric, v: number): { min: number; max: number; step: number } {
  if (metric === "rsi" && v >= 0 && v <= 100) return { min: 0, max: 100, step: Number.isInteger(v) ? 1 : 0.5 };
  if (metric === "price") return v > 0 ? { min: tidy(v / 2), max: tidy(v * 2), step: tidy(v / 100) } : { min: tidy(v * 2 - 1), max: tidy(Math.abs(v) + 1), step: 0.1 };
  const wide = Math.max(3, Math.ceil(Math.abs(v)) * 2);
  return { min: -wide, max: wide, step: 0.1 };
}
const quote = (s: string): string => `"${s.replace(/["\\\n\r]/g, "'")}"`;

export function toSource(input: Rules): string {
  const variables: string[] = [];
  const used = new Set<string>();
  const variable = (name: string, value: number, b: { min: number; max: number; step: number }, label: string): string => {
    let own = name;
    for (let n = 2; used.has(own); n += 1) own = `${name}_${String(n)}`;
    used.add(own);
    variables.push(`${own} = param(${String(value)}, min=${String(b.min)}, max=${String(b.max)}, step=${String(b.step)}, label=${quote(label)})`);
    return own;
  };
  const { exit, risk } = input;
  variable("stop_pct", exit.stop_loss_pct, { min: 0.1, max: 20, step: 0.1 }, "Stop, %");
  if (exit.take_profit_pct !== undefined) variable("target_pct", exit.take_profit_pct, { min: 0.1, max: input.side === "short" ? 99 : 100, step: 0.1 }, "Target, %");
  const said = (r: Rule, when: string): string => `${SAID[r.metric](r.bars ?? DEFAULT_BARS)} ${r.op} ${variable(`${when}_${NAMED[r.metric]}`, r.value, bounds(r.metric, r.value), `${when === "exit" ? "Leave" : "Enter"}: ${LABEL[r.metric]}`)}`;
  const all = "all" in input.entry;
  const rules = "all" in input.entry ? input.entry.all : input.entry.any;
  const enter = rules.map((r) => said(r, "entry")).join(all ? "\n        and " : "\n        or ");
  const leave = (exit.any ?? []).map((r) => said(r, "exit")).join("\n        or ");
  const order = ["stop=stop_pct", ...(exit.take_profit_pct === undefined ? [] : ["target=target_pct"]), ...(exit.max_hold_bars === undefined ? [] : [`hold=${String(exit.max_hold_bars)}`])].join(", ");
  return `name = ${quote(input.name)}
universe = [${quote(input.symbol)}]
timeframe = ${quote(input.timeframe)}

# Variables
${variables.join("\n")}

# Risk, in percent of the account
risk_per_trade = ${String(risk.risk_per_trade_pct)}
max_leverage = ${String(risk.max_leverage)}
cooldown = ${String(risk.cooldown_bars)}


def on_bar():
${leave === "" ? "" : `    if position.open and (\n        ${leave}\n    ):\n        go_flat()\n`}    if not position.open and (
        ${enter}
    ):
        go_${input.side}(${order})
`;
}

/** The file for an older playbook's saved JSON, or null when it is not one. */
export function sourceOf(saved: unknown): string | null {
  const r = PlaybookInput.safeParse(saved);
  return r.success ? toSource(r.data) : null;
}
