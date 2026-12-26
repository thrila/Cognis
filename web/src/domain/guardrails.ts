import type { Guardrails, Program } from "../api/schemas.js";

// The guardrail controls: what each may be set to on one account. The server decides again; this
// keeps the sliders inside what it accepts (core/guardrails.ts there).

/** Cognis stays inside this share of the program's own limits. */
const LOOSEST_BPS = 9_000;
type Limits = Pick<Program, "daily_loss_bps" | "max_drawdown_bps" | "profit_target_bps" | "best_day_max_bps">;

export interface Control {
  readonly key: Exclude<keyof Guardrails, "daily_profit_cap_bps">;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** What the account itself allows, where it has a rule. */
  readonly allows: number | null;
  readonly show: (v: number) => string;
}

const percent = (bps: number): string => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : bps % 10 === 0 ? 1 : 2)}%`;
const count = (v: number): string => String(v);
const inside = (bps: number): number => Math.floor((bps * LOOSEST_BPS) / 10_000);

export function controlsFor(p: Limits): Control[] {
  return [
    { key: "daily_stop_bps", label: "Stop for the day at", min: 10, max: inside(p.daily_loss_bps), step: 10, allows: p.daily_loss_bps, show: percent },
    { key: "drawdown_stop_bps", label: "Stop for good at", min: 10, max: inside(p.max_drawdown_bps), step: 10, allows: p.max_drawdown_bps, show: percent },
    { key: "risk_per_trade_bps", label: "Risk per trade, at most", min: 1, max: 200, step: 1, allows: null, show: percent },
    { key: "max_leverage_x100", label: "Leverage, at most", min: 10, max: 2_500, step: 10, allows: null, show: (v) => `${(v / 100).toFixed(v % 100 === 0 ? 0 : 1)}x` },
    { key: "max_trades_per_day", label: "Trades a day", min: 1, max: 50, step: 1, allows: null, show: count },
    { key: "max_losses_in_row", label: "Losses in a row", min: 1, max: 20, step: 1, allows: null, show: count },
  ];
}

/** The same guardrails moved inside what this account allows. */
export function fit(g: Guardrails, p: Limits): Guardrails {
  const out = { ...g };
  for (const c of controlsFor(p)) out[c.key] = Math.min(c.max, Math.max(c.min, out[c.key]));
  out.risk_per_trade_bps = Math.min(out.risk_per_trade_bps, out.daily_stop_bps);
  if (p.best_day_max_bps !== null) {
    const cap = Math.floor((p.profit_target_bps * p.best_day_max_bps) / 10_000);
    out.daily_profit_cap_bps = Math.min(out.daily_profit_cap_bps ?? cap, cap);
  }
  return out;
}

export const same = (a: Guardrails, b: Guardrails): boolean =>
  a.daily_stop_bps === b.daily_stop_bps &&
  a.drawdown_stop_bps === b.drawdown_stop_bps &&
  a.risk_per_trade_bps === b.risk_per_trade_bps &&
  a.max_leverage_x100 === b.max_leverage_x100 &&
  a.max_trades_per_day === b.max_trades_per_day &&
  a.max_losses_in_row === b.max_losses_in_row &&
  a.daily_profit_cap_bps === b.daily_profit_cap_bps;
